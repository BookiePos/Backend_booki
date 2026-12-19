import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  AbonoCondicionado,
  CuentaCobrarData,
  CuentaViva,
  NuevaCuentaCobrar,
} from '../../domain/finanzas';
import type { ReceivableStatus } from '../../domain/finance.constants';
import type { CuentaCobrarRepository } from '../../domain/repositories/cuenta-cobrar.repository';
import { FinanceReceivable, FinanceReceivableDocument } from '../schemas/finance-receivable.schema';
import { aPlano, filtroSedes, oid } from './plano';

const REFS = ['sedeId', 'customerId', 'saleId'] as const;
const plano = (doc: FinanceReceivableDocument): CuentaCobrarData => aPlano<CuentaCobrarData>(doc, REFS);

/** Cuentas por cobrar sobre Mongo (`finance_receivables`). */
@Injectable()
export class CuentaCobrarMongoRepository implements CuentaCobrarRepository {
  constructor(@InjectModel(FinanceReceivable.name) private readonly cuentas: Model<FinanceReceivableDocument>) {}

  async listar(filtro: {
    sedeIds?: readonly string[] | null;
    estado?: ReceivableStatus;
  }): Promise<CuentaCobrarData[]> {
    const f: Record<string, unknown> = { ...filtroSedes(filtro.sedeIds) };
    if (filtro.estado) f.status = filtro.estado;
    const docs = await this.cuentas.find(f).sort({ dueDate: 1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<CuentaCobrarData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.cuentas.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nueva: NuevaCuentaCobrar): Promise<CuentaCobrarData> {
    const doc = await this.cuentas.create({
      ...nueva,
      sedeId: oid(nueva.sedeId),
      customerId: nueva.customerId ? oid(nueva.customerId) : undefined,
      saleId: nueva.saleId ? oid(nueva.saleId) : undefined,
    });
    return plano(doc);
  }

  async abonar(id: string, condicion: AbonoCondicionado): Promise<CuentaCobrarData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    // Update atómico condicionado a lo que se leyó: un save() del documento
    // leído resucitaría la CxC anulada o pisaría el otro abono.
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
