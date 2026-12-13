import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  CambiosGasto,
  FiltroGastos,
  GastoData,
  GastoParaResultados,
  NuevoGasto,
} from '../../domain/finanzas';
import type { GastoRepository } from '../../domain/repositories/gasto.repository';
import { FinanceExpense, FinanceExpenseDocument } from '../schemas/finance-expense.schema';
import { aPlano, aplicar, conDuplicado, filtroFechas, filtroSedes, oid } from './plano';

const REFS = ['sedeId', 'categoryId', 'supplierId', 'recurringTemplateId'] as const;
const plano = (doc: FinanceExpenseDocument): GastoData => aPlano<GastoData>(doc, REFS);

/**
 * Gastos sobre Mongo (`finance_expenses`). El índice único parcial
 * (recurringTemplateId, recurringPeriod) es el que hace idempotente la
 * generación de gastos recurrentes.
 */
@Injectable()
export class GastoMongoRepository implements GastoRepository {
  constructor(@InjectModel(FinanceExpense.name) private readonly gastos: Model<FinanceExpenseDocument>) {}

  async listar(filtro: FiltroGastos): Promise<GastoData[]> {
    const f: Record<string, unknown> = { ...filtroSedes(filtro.sedeIds) };
    const fechas = filtroFechas(filtro.desde, filtro.hasta);
    if (fechas) f.date = fechas;
    if (filtro.estado) f.status = filtro.estado;
    const docs = await this.gastos.find(f).sort({ date: -1, createdAt: -1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<GastoData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.gastos.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nuevo: NuevoGasto): Promise<GastoData> {
    const doc = await conDuplicado(() =>
      this.gastos.create({
        ...nuevo,
        sedeId: oid(nuevo.sedeId),
        categoryId: oid(nuevo.categoryId),
        supplierId: nuevo.supplierId ? oid(nuevo.supplierId) : undefined,
        recurringTemplateId: nuevo.recurringTemplateId ? oid(nuevo.recurringTemplateId) : undefined,
      }),
    );
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosGasto): Promise<GastoData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.gastos.findById(id).exec();
    if (!doc) return null;
    aplicar(doc as unknown as Record<string, unknown>, cambios, ['categoryId', 'supplierId']);
    await doc.save();
    return plano(doc);
  }

  async eliminar(id: string): Promise<void> {
    await this.gastos.deleteOne({ _id: oid(id) }).exec();
  }

  async listarParaResultados(filtro: {
    desde: string;
    hasta: string;
    sedeIds: readonly string[] | null;
    categoriaId?: string;
  }): Promise<GastoParaResultados[]> {
    const f: Record<string, unknown> = {
      date: { $gte: filtro.desde, $lte: filtro.hasta },
      ...filtroSedes(filtro.sedeIds),
    };
    if (filtro.categoriaId) f.categoryId = oid(filtro.categoriaId);
    const docs = await this.gastos
      .find(f)
      .select('categoryId categoryName date amount taxAmount sedeId')
      .exec();
    return docs.map((d) => aPlano<GastoParaResultados>(d, ['sedeId', 'categoryId']));
  }

  async listarRecurrentes(filtro: {
    desde: string;
    hasta: string;
    sedeIds: readonly string[] | null;
  }): Promise<{ amount: number }[]> {
    const docs = await this.gastos
      .find({
        recurring: true,
        date: { $gte: filtro.desde, $lte: filtro.hasta },
        ...filtroSedes(filtro.sedeIds),
      })
      .select('amount')
      .exec();
    return docs.map((d) => ({ amount: d.amount }));
  }
}
