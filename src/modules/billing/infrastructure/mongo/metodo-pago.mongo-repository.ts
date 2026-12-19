import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CONTROL_CONNECTION } from '../../../control/domain/control.constants';
import type { MetodoPagoData, NuevoMetodoPago } from '../../domain/suscripcion';
import type { MetodoPagoRepository } from '../../domain/repositories/metodo-pago.repository';
import { PaymentMethod, PaymentMethodDocument } from '../schemas/payment-method.schema';
import { aPlano } from './plano';

/** Tarjetas guardadas sobre Mongo (`billing_payment_methods`, conexión del control-plane). */
@Injectable()
export class MetodoPagoMongoRepository implements MetodoPagoRepository {
  constructor(
    @InjectModel(PaymentMethod.name, CONTROL_CONNECTION)
    private readonly paymentMethods: Model<PaymentMethodDocument>,
  ) {}

  async buscarPorEmpresa(businessId: string): Promise<MetodoPagoData | null> {
    const doc = await this.paymentMethods.findOne({ businessId }).exec();
    return doc ? aPlano<MetodoPagoData>(doc) : null;
  }

  async guardar(businessId: string, metodo: NuevoMetodoPago): Promise<void> {
    await this.paymentMethods
      .updateOne({ businessId }, { businessId, ...metodo }, { upsert: true, setDefaultsOnInsert: true })
      .exec();
  }
}
