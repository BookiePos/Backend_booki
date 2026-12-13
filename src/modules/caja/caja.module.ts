import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  CajaSession,
  CajaSessionSchema,
} from './infrastructure/schemas/caja-session.schema';
import {
  CajaMovement,
  CajaMovementSchema,
} from './infrastructure/schemas/caja-movement.schema';
import { Sale, SaleSchema } from '../sales/infrastructure/schemas/sale.schema';
import { Order, OrderSchema } from '../sales/infrastructure/schemas/order.schema';
import { CoreParamsModule } from '../core-params/core-params.module';
import { SedesModule } from '../sedes/sedes.module';
import { CajaService } from './application/caja.service';
import { CajaController } from './infrastructure/caja.controller';
import { SESION_CAJA_REPOSITORY } from './domain/repositories/sesion-caja.repository';
import { MOVIMIENTO_CAJA_REPOSITORY } from './domain/repositories/movimiento-caja.repository';
import { VENTAS_DEL_TURNO_REPOSITORY } from './domain/repositories/ventas-del-turno.repository';
import { SesionCajaMongoRepository } from './infrastructure/mongo/sesion-caja.mongo-repository';
import { MovimientoCajaMongoRepository } from './infrastructure/mongo/movimiento-caja.mongo-repository';
import { VentasDelTurnoMongoRepository } from './infrastructure/mongo/ventas-del-turno.mongo-repository';

@Module({
  imports: [
    CoreParamsModule,
    SedesModule,
    TenantMongooseModule.forFeature([
      { name: CajaSession.name, schema: CajaSessionSchema },
      { name: CajaMovement.name, schema: CajaMovementSchema },
      { name: Sale.name, schema: SaleSchema },
      { name: Order.name, schema: OrderSchema },
    ]),
  ],
  controllers: [CajaController],
  providers: [
    CajaService,
    { provide: SESION_CAJA_REPOSITORY, useClass: SesionCajaMongoRepository },
    { provide: MOVIMIENTO_CAJA_REPOSITORY, useClass: MovimientoCajaMongoRepository },
    { provide: VENTAS_DEL_TURNO_REPOSITORY, useClass: VentasDelTurnoMongoRepository },
  ],
  // Los repositorios de turnos y movimientos los usa `sales` (cobrar, anular, modo sin conexión).
  exports: [CajaService, SESION_CAJA_REPOSITORY, MOVIMIENTO_CAJA_REPOSITORY],
})
export class CajaModule {}
