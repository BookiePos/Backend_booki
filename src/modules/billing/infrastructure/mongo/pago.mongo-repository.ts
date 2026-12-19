import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CONTROL_CONNECTION } from '../../../control/domain/control.constants';
import type { NuevoPago, PagoData } from '../../domain/suscripcion';
import type { PagoRepository } from '../../domain/repositories/pago.repository';
import { Payment, PaymentDocument } from '../schemas/payment.schema';
import { aPlano } from './plano';

const plano = (doc: PaymentDocument): PagoData => aPlano<PagoData>(doc);

/** Cobros sobre Mongo (`billing_payments`, conexión del control-plane). */
@Injectable()
export class PagoMongoRepository implements PagoRepository {
  constructor(
    @InjectModel(Payment.name, CONTROL_CONNECTION)
    private readonly payments: Model<PaymentDocument>,
  ) {}

  async crear(datos: NuevoPago): Promise<PagoData> {
    return plano(await this.payments.create(datos));
  }

  async buscarPorReferencia(reference: string): Promise<PagoData | null> {
    const doc = await this.payments.findOne({ reference }).exec();
    return doc ? plano(doc) : null;
  }

  async buscarDeEmpresaPorReferencia(businessId: string, reference: string): Promise<PagoData | null> {
    const doc = await this.payments.findOne({ businessId, reference }).exec();
    return doc ? plano(doc) : null;
  }

  async listarRecientesDeEmpresa(businessId: string, tope: number): Promise<PagoData[]> {
    const docs = await this.payments.find({ businessId }).sort({ createdAt: -1 }).limit(tope).exec();
    return docs.map(plano);
  }

  async fijarTransaccion(id: string, wompiTransactionId: string): Promise<void> {
    await this.payments.updateOne({ _id: id }, { $set: { wompiTransactionId } }).exec();
  }

  async listarPendientesParaConciliar(antesDe: Date, tope: number): Promise<PagoData[]> {
    const docs = await this.payments
      .find({
        status: 'pending',
        wompiTransactionId: { $ne: null },
        createdAt: { $lte: antesDe },
      })
      // Primero los que hace más tiempo no se consultan (nunca = primero): si
      // no, un centenar de pagos atascados acapararía el cupo cada día y los
      // nuevos no se revisarían nunca.
      .sort({ lastReconcileAt: 1, createdAt: 1 })
      .limit(tope)
      .exec();
    return docs.map(plano);
  }

  async marcarConciliado(id: string, cuando: Date): Promise<void> {
    await this.payments.updateOne({ _id: id }, { $set: { lastReconcileAt: cuando } }).exec();
  }

  async listarAprobadosSinTerminar(version: number, caducadaAntes: Date, tope: number): Promise<PagoData[]> {
    const docs = await this.payments
      .find({
        status: 'approved',
        applied: { $ne: true },
        // Solo los que reservó este protocolo: uno aprobado por el código
        // anterior no dice qué efectos hizo y re-aplicarlo podría duplicarlos.
        applyVersion: version,
        $or: [{ applyingAt: null }, { applyingAt: { $lte: caducadaAntes } }],
      })
      .sort({ updatedAt: 1 })
      .limit(tope)
      .exec();
    return docs.map(plano);
  }

  async pasarDePendienteA(id: string, estado: string): Promise<boolean> {
    // Transición atómica desde `pending`: la copia en memoria puede estar
    // vieja (otro proceso ya lo aprobó).
    const transicion = await this.payments
      .findOneAndUpdate(
        { _id: id, status: 'pending', applied: { $ne: true } },
        { $set: { status: estado } },
        { new: true },
      )
      .exec();
    return !!transicion;
  }

  async reservarAplicacion(
    id: string,
    ahora: Date,
    caducadaAntes: Date,
    version: number,
  ): Promise<PagoData | null> {
    const reservado = await this.payments
      .findOneAndUpdate(
        {
          _id: id,
          applied: { $ne: true },
          $and: [
            { $or: [{ applyingAt: null }, { applyingAt: { $lte: caducadaAntes } }] },
            // Un `approved` sin versión es del código anterior: no se toca.
            { $or: [{ status: { $ne: 'approved' } }, { applyVersion: version }] },
          ],
        },
        { $set: { status: 'approved', applyingAt: ahora, applyVersion: version } },
        { new: true },
      )
      .exec();
    return reservado ? plano(reservado) : null;
  }

  async anotarEfecto(id: string, nombre: string): Promise<void> {
    await this.payments.updateOne({ _id: id }, { $addToSet: { effectsDone: nombre } }).exec();
  }

  async soltarReserva(id: string, applyingAt: Date): Promise<void> {
    await this.payments.updateOne({ _id: id, applyingAt }, { $set: { applyingAt: null } }).exec();
  }

  async cerrarAplicacion(id: string): Promise<void> {
    await this.payments.updateOne({ _id: id }, { $set: { applied: true, applyingAt: null } }).exec();
  }
}
