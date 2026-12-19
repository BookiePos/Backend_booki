import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  AbonoCondicionado,
  CuentaPagarData,
  CuentaViva,
  NuevaCuentaPagar,
} from '../../domain/finanzas';
import type { PayableStatus } from '../../domain/finance.constants';
import type { CuentaPagarRepository } from '../../domain/repositories/cuenta-pagar.repository';
import { FinancePayable, FinancePayableDocument } from '../schemas/finance-payable.schema';
import { aPlano, filtroSedes, oid } from './plano';

const REFS = ['sedeId', 'supplierId', 'categoryId'] as const;
const plano = (doc: FinancePayableDocument): CuentaPagarData => aPlano<CuentaPagarData>(doc, REFS);

/** Cuentas por pagar sobre Mongo (`finance_payables`). */
@Injectable()
export class CuentaPagarMongoRepository implements CuentaPagarRepository {
  constructor(@InjectModel(FinancePayable.name) private readonly cuentas: Model<FinancePayableDocument>) {}

  async listar(filtro: {
    sedeIds?: readonly string[] | null;
    estado?: PayableStatus;
  }): Promise<CuentaPagarData[]> {
    const f: Record<string, unknown> = { ...filtroSedes(filtro.sedeIds) };
    if (filtro.estado) f.status = filtro.estado;
    const docs = await this.cuentas.find(f).sort({ dueDate: 1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<CuentaPagarData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.cuentas.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nueva: NuevaCuentaPagar): Promise<CuentaPagarData> {
    const doc = await this.cuentas.create({
      ...nueva,
      sedeId: oid(nueva.sedeId),
      supplierId: nueva.supplierId ? oid(nueva.supplierId) : undefined,
      categoryId: nueva.categoryId ? oid(nueva.categoryId) : undefined,
    });
    return plano(doc);
  }

  async abonar(id: string, condicion: AbonoCondicionado): Promise<CuentaPagarData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    // Update atómico condicionado a lo que se leyó: un save() del documento
    // leído resucitaría la CxP anulada o pisaría el otro abono.
    const doc = await this.cuentas
      .findOneAndUpdate(
        { _id: oid(id), status: { $ne: 'void' }, paidAmount: condicion.paidAmountLeido },
        {
          $push: { payments: condicion.abono },
          $inc: { paidAmount: condicion.abono.amount },
          $set: { status: condicion.estado },
        },
        { new: true },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async listarVivas(sedeIds: readonly string[] | null): Promise<CuentaViva[]> {
    const docs = await this.cuentas
      .find({ status: { $in: ['open', 'partial'] }, ...filtroSedes(sedeIds) })
      .select('amount paidAmount dueDate')
      .exec();
    return docs.map((d) => aPlano<CuentaViva>(d));
  }
}
