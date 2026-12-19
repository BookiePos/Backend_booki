import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  CambiosPresupuesto,
  LineaPresupuestoData,
  NuevoPresupuesto,
  PresupuestoData,
} from '../../domain/finanzas';
import type { PresupuestoRepository } from '../../domain/repositories/presupuesto.repository';
import { FinanceBudget, FinanceBudgetDocument } from '../schemas/finance-budget.schema';
import { aPlano, oid, oids } from './plano';

const aLineas = (lineas: readonly LineaPresupuestoData[]) =>
  lineas.map((l) => ({
    categoryId: oid(l.categoryId),
    categoryName: l.categoryName,
    kind: l.kind,
    monthly: l.monthly,
  }));

function plano(doc: FinanceBudgetDocument): PresupuestoData {
  const p = aPlano<PresupuestoData>(doc, ['sedeId']);
  // Las referencias de las líneas son ObjectId en la base: cadenas hacia fuera.
  return {
    ...p,
    lines: p.lines.map((l) => ({ ...l, categoryId: String(l.categoryId) })),
  };
}

/** Presupuestos anuales sobre Mongo (`finance_budgets`). */
@Injectable()
export class PresupuestoMongoRepository implements PresupuestoRepository {
  constructor(@InjectModel(FinanceBudget.name) private readonly presupuestos: Model<FinanceBudgetDocument>) {}

  async listar(filtro: {
    sedeIds: readonly string[] | null;
    fiscalYear?: number;
  }): Promise<PresupuestoData[]> {
    const f: Record<string, unknown> = {};
    if (filtro.fiscalYear) f.fiscalYear = filtro.fiscalYear;
    if (filtro.sedeIds) f.$or = [{ sedeId: { $in: oids(filtro.sedeIds) } }, { sedeId: null }];
    const docs = await this.presupuestos.find(f).sort({ fiscalYear: -1, name: 1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<PresupuestoData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.presupuestos.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nuevo: NuevoPresupuesto): Promise<PresupuestoData> {
    const doc = await this.presupuestos.create({
      ...nuevo,
      sedeId: nuevo.sedeId ? oid(nuevo.sedeId) : null,
      lines: aLineas(nuevo.lines),
    });
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosPresupuesto): Promise<PresupuestoData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.presupuestos.findById(id).exec();
    if (!doc) return null;
    if (cambios.name !== undefined) doc.name = cambios.name;
    if (cambios.scenario !== undefined) doc.scenario = cambios.scenario;
    if (cambios.status !== undefined) doc.status = cambios.status;
    if (cambios.lines !== undefined) doc.lines = aLineas(cambios.lines);
    await doc.save();
    return plano(doc);
  }

  async eliminar(id: string): Promise<void> {
    await this.presupuestos.deleteOne({ _id: oid(id) }).exec();
  }
}
