import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  RestaurantTable,
  RestaurantTableSchema,
} from './infrastructure/schemas/restaurant-table.schema';
import {
  RestaurantOrder,
  RestaurantOrderSchema,
} from './infrastructure/schemas/restaurant-order.schema';

import { CoreAuthModule } from '../core-auth/core-auth.module';
import { CoreParamsModule } from '../core-params/core-params.module';
import { CoreTaxModule } from '../core-tax/core-tax.module';
import { SalesModule } from '../sales/sales.module';
import { RestaurantService } from './application/restaurant.service';
import { RestaurantController } from './infrastructure/restaurant.controller';
import { MESA_REPOSITORY } from './domain/repositories/mesa.repository';
import { COMANDA_REPOSITORY } from './domain/repositories/comanda.repository';
import { MesaMongoRepository } from './infrastructure/mongo/mesa.mongo-repository';
import { ComandaMongoRepository } from './infrastructure/mongo/comanda.mongo-repository';
import { MesaPgRepository } from './infrastructure/postgres/mesa.pg-repository';
import { ComandaPgRepository } from './infrastructure/postgres/comanda.pg-repository';
import { repositorio } from '../../shared/db/motor';
import type { MesaRepository } from './domain/repositories/mesa.repository';
import type { ComandaRepository } from './domain/repositories/comanda.repository';

@Module({
  imports: [
    CoreAuthModule,
    CoreParamsModule,
    CoreTaxModule,
    // Cuentas del POS (OrdersService) y el contador de consecutivos.
    SalesModule,
    TenantMongooseModule.forFeature([
      { name: RestaurantTable.name, schema: RestaurantTableSchema },
      { name: RestaurantOrder.name, schema: RestaurantOrderSchema },
    ]),
  ],
  controllers: [RestaurantController],
  providers: [
    RestaurantService,
    repositorio<MesaRepository>(MESA_REPOSITORY, MesaMongoRepository, MesaPgRepository),
    repositorio<ComandaRepository>(COMANDA_REPOSITORY, ComandaMongoRepository, ComandaPgRepository),
  ],
  exports: [RestaurantService, MESA_REPOSITORY, COMANDA_REPOSITORY],
})
export class RestaurantModule {}
