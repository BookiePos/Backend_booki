import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CONTROL_CONNECTION } from '../../../control/domain/control.constants';
import type { AltaSuscripcion, CambiosSuscripcion, SuscripcionData } from '../../domain/suscripcion';
import type { SuscripcionRepository } from '../../domain/repositories/suscripcion.repository';
import { Subscription, SubscriptionDocument } from '../schemas/subscription.schema';
import { aPlano } from './plano';

const plano = (doc: SubscriptionDocument): SuscripcionData => aPlano<SuscripcionData>(doc);

/** Suscripciones sobre Mongo (`subscriptions`, conexión del control-plane). */
@Injectable()
export class SuscripcionMongoRepository implements SuscripcionRepository {
  constructor(
    @InjectModel(Subscription.name, CONTROL_CONNECTION)
    private readonly subs: Model<SubscriptionDocument>,
  ) {}

  async buscarPorEmpresa(businessId: string): Promise<SuscripcionData | null> {
    const doc = await this.subs.findOne({ businessId }).exec();
    return doc ? plano(doc) : null;
  }

  async guardarAlta(businessId: string, alta: AltaSuscripcion): Promise<SuscripcionData> {
    const doc = await this.subs.findOneAndUpdate(
      { businessId },
      { businessId, ...alta },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosSuscripcion): Promise<void> {
    const $set: Record<string, unknown> = {};
    const $unset: Record<string, ''> = {};
    for (const [campo, valor] of Object.entries(cambios)) {
      if (valor === undefined) continue;
      if (valor === null) $unset[campo] = '';
      else $set[campo] = valor;
    }
    const update: Record<string, unknown> = {};
    if (Object.keys($set).length) update.$set = $set;
    if (Object.keys($unset).length) update.$unset = $unset;
    if (Object.keys(update).length === 0) return;
    await this.subs.updateOne({ _id: id }, update).exec();
  }

  async apuntarATarjeta(businessId: string, paymentSourceId: number, customerEmail: string): Promise<void> {
    await this.subs.updateOne({ businessId }, { paymentSourceId, customerEmail }).exec();
  }

  async listarPorCobrar(ahora: Date): Promise<SuscripcionData[]> {
    const docs = await this.subs.find({ status: 'active', nextChargeAt: { $lte: ahora } }).exec();
    return docs.map(plano);
  }

  async listarEnMora(): Promise<SuscripcionData[]> {
    const docs = await this.subs.find({ status: 'past_due' }).exec();
    return docs.map(plano);
  }

  async listarCanceladasSinRetirar(ahora: Date): Promise<SuscripcionData[]> {
    const docs = await this.subs
      .find({ status: 'canceled', accessEndedAt: null, currentPeriodEnd: { $lte: ahora } })
      .exec();
    return docs.map(plano);
  }

  async reservarIntentoDeCobro(
    sub: Pick<SuscripcionData, 'id' | 'status' | 'lastChargeAttemptAt'>,
    intento: Date,
    cobro?: { ahora: Date; proximoCobro: Date },
  ): Promise<boolean> {
    // Reserva atómica: el filtro lleva el valor que se leyó de `lastChargeAttemptAt`.
    const filtro: Record<string, unknown> = {
      _id: sub.id,
      status: sub.status,
      lastChargeAttemptAt: sub.lastChargeAttemptAt ?? null,
    };
    const cambios: Record<string, unknown> = { lastChargeAttemptAt: intento };
    if (cobro) {
      filtro.nextChargeAt = { $lte: cobro.ahora };
      cambios.nextChargeAt = cobro.proximoCobro;
    }
    const reserva = await this.subs.updateOne(filtro, { $set: cambios }).exec();
    return reserva.modifiedCount === 1;
  }
}
