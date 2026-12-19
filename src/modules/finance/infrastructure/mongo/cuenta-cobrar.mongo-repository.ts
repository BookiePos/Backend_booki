import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  AbonoCondicionado,
  AjusteCartera,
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

  async buscarDeVenta(ventaId: string): Promise<CuentaCobrarData | null> {
    if (!Types.ObjectId.isValid(ventaId)) return null;
    const doc = await this.cuentas.findOne({ saleId: oid(ventaId) }).exec();
    return doc ? plano(doc) : null;
  }

  async buscarNoAnuladaDeVenta(ventaId: string): Promise<CuentaCobrarData | null> {
    if (!Types.ObjectId.isValid(ventaId)) return null;
    const doc = await this.cuentas.findOne({ saleId: oid(ventaId), status: { $ne: 'void' } }).exec();
    return doc ? plano(doc) : null;
  }

  async anularSiSinAbonos(ventaId: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(ventaId)) return false;
    const doc = await this.cuentas
      .findOneAndUpdate(
        { saleId: oid(ventaId), status: 'open', paidAmount: 0 },
        { $set: { status: 'void' } },
        { new: true },
      )
      .exec();
    return !!doc;
  }

  async reabrirAnulada(ventaId: string): Promise<void> {
    if (!Types.ObjectId.isValid(ventaId)) return;
    await this.cuentas
      .updateOne({ saleId: oid(ventaId), status: 'void', paidAmount: 0 }, { $set: { status: 'open' } })
      .exec();
  }

  async listarAbiertasDeCliente(clienteId: string): Promise<CuentaCobrarData[]> {
    if (!Types.ObjectId.isValid(clienteId)) return [];
    // El cliente se guarda como ObjectId: el esquema lo deja Mixed y no convierte cadenas.
    const docs = await this.cuentas
      .find({ customerId: oid(clienteId), status: { $in: ['open', 'partial'] } })
      .sort({ dueDate: 1, issueDate: 1 })
      .exec();
    return docs.map(plano);
  }

  async listarConAjuste(returnId: string, clienteId?: string): Promise<CuentaCobrarData[]> {
    const filtro: Record<string, unknown> = { 'ajustes.returnId': returnId };
    if (clienteId) {
      if (!Types.ObjectId.isValid(clienteId)) return [];
      filtro.customerId = oid(clienteId);
    }
    const docs = await this.cuentas.find(filtro).exec();
    return docs.map(plano);
  }

  async descontar(
    cuenta: Pick<CuentaCobrarData, 'id' | 'amount' | 'paidAmount'>,
    ajuste: AjusteCartera,
    estado: ReceivableStatus,
  ): Promise<CuentaCobrarData | null> {
    const doc = await this.cuentas
      .findOneAndUpdate(
        { _id: oid(cuenta.id), amount: cuenta.amount, paidAmount: cuenta.paidAmount, status: { $ne: 'void' } },
        { $inc: { amount: -ajuste.amount }, $push: { ajustes: ajuste }, $set: { status: estado } },
        { new: true },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async revertirAjuste(
    donde: { cuentaId: string } | { ventaId: string },
    returnId: string,
    abono: number,
  ): Promise<CuentaCobrarData | null> {
    const clave = 'cuentaId' in donde ? donde.cuentaId : donde.ventaId;
    if (!Types.ObjectId.isValid(clave)) return null;
    const filtro =
      'cuentaId' in donde
        ? { _id: oid(donde.cuentaId), 'ajustes.returnId': returnId }
        : { saleId: oid(donde.ventaId), 'ajustes.returnId': returnId };
    const doc = await this.cuentas
      .findOneAndUpdate(filtro, { $inc: { amount: abono }, $pull: { ajustes: { returnId } } }, { new: true })
      .exec();
    return doc ? plano(doc) : null;
  }

  async fijarEstado(id: string, estado: ReceivableStatus): Promise<void> {
    await this.cuentas.updateOne({ _id: oid(id) }, { $set: { status: estado } }).exec();
  }

  async listarVivas(sedeIds: readonly string[] | null): Promise<CuentaViva[]> {
    const docs = await this.cuentas
      .find({ status: { $in: ['open', 'partial'] }, ...filtroSedes(sedeIds) })
      .select('amount paidAmount dueDate')
      .exec();
    return docs.map((d) => aPlano<CuentaViva>(d));
  }
}
