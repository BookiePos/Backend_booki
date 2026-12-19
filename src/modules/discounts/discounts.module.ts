import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  Discount,
  DiscountSchema,
} from './infrastructure/schemas/discount.schema';
import { DiscountsService } from './application/discounts.service';
import { DiscountsController } from './infrastructure/discounts.controller';
import { DESCUENTO_REPOSITORY } from './domain/repositories/descuento.repository';
import { DescuentoMongoRepository } from './infrastructure/mongo/descuento.mongo-repository';

@Module({
  imports: [
    TenantMongooseModule.forFeature([{ name: Discount.name, schema: DiscountSchema }]),
  ],
  controllers: [DiscountsController],
  providers: [
    DiscountsService,
    { provide: DESCUENTO_REPOSITORY, useClass: DescuentoMongoRepository },
  ],
  // El repositorio se exporta para que SalesModule resuelva los descuentos de
  // una venta sin tocar el modelo.
  exports: [DiscountsService, DESCUENTO_REPOSITORY],
})
export class DiscountsModule {}
