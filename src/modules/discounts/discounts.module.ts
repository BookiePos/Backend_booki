import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  Discount,
  DiscountSchema,
} from './infrastructure/schemas/discount.schema';
import { DiscountsService } from './application/discounts.service';
import { DiscountsController } from './infrastructure/discounts.controller';
import { DESCUENTO_REPOSITORY, type DescuentoRepository } from './domain/repositories/descuento.repository';
import { DescuentoMongoRepository } from './infrastructure/mongo/descuento.mongo-repository';
import { DescuentoPgRepository } from './infrastructure/postgres/descuento.pg-repository';
import { repositorio } from '../../shared/db/motor';

@Module({
  imports: [
    TenantMongooseModule.forFeature([{ name: Discount.name, schema: DiscountSchema }]),
  ],
  controllers: [DiscountsController],
  providers: [
    DiscountsService,
    repositorio<DescuentoRepository>(DESCUENTO_REPOSITORY, DescuentoMongoRepository, DescuentoPgRepository),
  ],
  // El repositorio se exporta para que SalesModule resuelva los descuentos de
  // una venta sin tocar el modelo.
  exports: [DiscountsService, DESCUENTO_REPOSITORY],
})
export class DiscountsModule {}
