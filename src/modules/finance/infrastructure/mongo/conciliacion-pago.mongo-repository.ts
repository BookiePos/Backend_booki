import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ConciliacionPagoData, NuevaConciliacionPago } from '../../domain/finanzas';
import type { ConciliacionPagoRepository } from '../../domain/repositories/conciliacion-pago.repository';
import { PaymentSettlement, PaymentSettlementDocument } from '../schemas/payment-settlement.schema';
import { aPlano, conDuplicado, oid } from './plano';

const plano = (doc: PaymentSettlementDocument): ConciliacionPagoData =>
  aPlano<ConciliacionPagoData>(doc, ['sedeId']);

/**
 * Conciliaciones de pagos digitales sobre Mongo (`payment_settlements`). El
 * índice único (sedeId, date, key) garantiza una conciliación por sede, día y
 * canal.
 */
@Injectable()
export class ConciliacionPagoMongoRepository implements ConciliacionPagoRepository {
  constructor(
    @InjectModel(PaymentSettlement.name) private readonly conciliaciones: Model<PaymentSettlementDocument>,
  ) {}

  async listarDelRango(sedeId: string, desde: string, hasta: string): Promise<ConciliacionPagoData[]> {
    const docs = await this.conciliaciones
      .find({ sedeId: oid(sedeId), date: { $gte: desde, $lte: hasta } })
      .exec();
    return docs.map(plano);
  }

  async listarClaves(sedeId: string, desde: string, hasta: string): Promise<{ date: string; key: string }[]> {
    const docs = await this.conciliaciones
      .find({ sedeId: oid(sedeId), date: { $gte: desde, $lte: hasta } })
      .select('date key')
      .lean()
      .exec();
    return docs.map((d) => ({ date: d.date, key: d.key }));
  }

  async buscarPorId(id: string): Promise<ConciliacionPagoData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.conciliaciones.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nueva: NuevaConciliacionPago): Promise<ConciliacionPagoData> {
    const doc = await conDuplicado(() =>
      this.conciliaciones.create({ ...nueva, sedeId: oid(nueva.sedeId) }),
    );
    return plano(doc);
  }

  async eliminar(id: string): Promise<void> {
    await this.conciliaciones.deleteOne({ _id: oid(id) }).exec();
  }
}
