import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CONTROL_CONNECTION } from '../control/domain/control.constants';
import { ControlModule } from '../control/control.module';
import {
  Subscription,
  SubscriptionSchema,
} from './infrastructure/schemas/subscription.schema';
import { Payment, PaymentSchema } from './infrastructure/schemas/payment.schema';
import {
  PaymentMethod,
  PaymentMethodSchema,
} from './infrastructure/schemas/payment-method.schema';
import type { SuscripcionRepository } from './domain/repositories/suscripcion.repository';
import type { PagoRepository } from './domain/repositories/pago.repository';
import type { MetodoPagoRepository } from './domain/repositories/metodo-pago.repository';
import { SUSCRIPCION_REPOSITORY } from './domain/repositories/suscripcion.repository';
import { PAGO_REPOSITORY } from './domain/repositories/pago.repository';
import { METODO_PAGO_REPOSITORY } from './domain/repositories/metodo-pago.repository';
import { SuscripcionMongoRepository } from './infrastructure/mongo/suscripcion.mongo-repository';
import { PagoMongoRepository } from './infrastructure/mongo/pago.mongo-repository';
import { MetodoPagoMongoRepository } from './infrastructure/mongo/metodo-pago.mongo-repository';
import { repositorio } from '../../shared/db/motor';
import { MetodoPagoPgRepository } from './infrastructure/postgres/metodo-pago.pg-repository';
import { PagoPgRepository } from './infrastructure/postgres/pago.pg-repository';
import { SuscripcionPgRepository } from './infrastructure/postgres/suscripcion.pg-repository';
import { WompiClient } from './infrastructure/wompi.client';
import { BillingService } from './application/billing.service';
import { BillingScheduler } from './application/billing.scheduler';
import { BillingController } from './infrastructure/billing.controller';

/**
 * Facturación/suscripciones con Wompi. Sus modelos (suscripciones y pagos)
 * viven en el control-plane (conexión `control`), junto a las empresas. Reusa
 * `BusinessService` (ControlModule) para activar/suspender planes.
 */
@Module({
  imports: [
    ControlModule,
    MongooseModule.forFeature(
      [
        { name: Subscription.name, schema: SubscriptionSchema },
        { name: Payment.name, schema: PaymentSchema },
        { name: PaymentMethod.name, schema: PaymentMethodSchema },
      ],
      CONTROL_CONNECTION,
    ),
  ],
  controllers: [BillingController],
  providers: [
    WompiClient,
    BillingService,
    BillingScheduler,
    repositorio<SuscripcionRepository>(SUSCRIPCION_REPOSITORY, SuscripcionMongoRepository, SuscripcionPgRepository),
    repositorio<PagoRepository>(PAGO_REPOSITORY, PagoMongoRepository, PagoPgRepository),
    repositorio<MetodoPagoRepository>(METODO_PAGO_REPOSITORY, MetodoPagoMongoRepository, MetodoPagoPgRepository),
  ],
  // El scheduler se exporta para que CronModule lo dispare desde Vercel Cron.
  exports: [BillingService, BillingScheduler],
})
export class BillingModule {}
