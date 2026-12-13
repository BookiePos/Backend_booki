import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  CambiosGastoRecurrente,
  GastoRecurrenteData,
  NuevoGastoRecurrente,
} from '../../domain/finanzas';
import type { GastoRecurrenteRepository } from '../../domain/repositories/gasto-recurrente.repository';
import {
  FinanceRecurringExpense,
  FinanceRecurringExpenseDocument,
} from '../schemas/finance-recurring-expense.schema';
import { aPlano, aplicar, filtroSedes, oid } from './plano';

const REFS = ['sedeId', 'categoryId', 'supplierId'] as const;
const plano = (doc: FinanceRecurringExpenseDocument): GastoRecurrenteData =>
  aPlano<GastoRecurrenteData>(doc, REFS);

/** Plantillas de gastos recurrentes sobre Mongo (`finance_recurring_expenses`). */
@Injectable()
export class GastoRecurrenteMongoRepository implements GastoRecurrenteRepository {
  constructor(
    @InjectModel(FinanceRecurringExpense.name)
    private readonly plantillas: Model<FinanceRecurringExpenseDocument>,
  ) {}

  async listar(filtro: {
    sedeIds?: readonly string[] | null;
    activa?: boolean;
  }): Promise<GastoRecurrenteData[]> {
    const f: Record<string, unknown> = { ...filtroSedes(filtro.sedeIds) };
    if (filtro.activa !== undefined) f.active = filtro.activa;
    const docs = await this.plantillas.find(f).sort({ active: -1, concept: 1 }).exec();
    return docs.map(plano);
  }

  async listarActivas(filtro: {
    soloAutomaticas?: boolean;
    sedeIds?: readonly string[] | null;
  }): Promise<GastoRecurrenteData[]> {
    const f: Record<string, unknown> = { active: true };
    if (filtro.soloAutomaticas) f.autoGenerate = true;
    Object.assign(f, filtroSedes(filtro.sedeIds));
    const docs = await this.plantillas.find(f).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<GastoRecurrenteData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.plantillas.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nueva: NuevoGastoRecurrente): Promise<GastoRecurrenteData> {
    const doc = await this.plantillas.create({
      ...nueva,
      sedeId: oid(nueva.sedeId),
      categoryId: oid(nueva.categoryId),
      supplierId: nueva.supplierId ? oid(nueva.supplierId) : undefined,
    });
    return plano(doc);
  }

  async actualizar(
    id: string,
    cambios: CambiosGastoRecurrente & { lastGeneratedDate?: string | null },
  ): Promise<GastoRecurrenteData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.plantillas.findById(id).exec();
    if (!doc) return null;
    aplicar(doc as unknown as Record<string, unknown>, cambios, ['categoryId', 'supplierId']);
    await doc.save();
    return plano(doc);
  }

  async eliminar(id: string): Promise<void> {
    await this.plantillas.deleteOne({ _id: oid(id) }).exec();
  }
}
