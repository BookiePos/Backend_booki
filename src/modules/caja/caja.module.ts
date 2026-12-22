import { Module } from '@nestjs/common';
import { repositorio } from '../../shared/db/motor';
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
import { SESION_CAJA_REPOSITORY, type SesionCajaRepository } from './domain/repositories/sesion-caja.repository';
import { MOVIMIENTO_CAJA_REPOSITORY, type MovimientoCajaRepository } from './domain/repositories/movimiento-caja.repository';
import { VENTAS_DEL_TURNO_REPOSITORY } from './domain/repositories/ventas-del-turno.repository';
import { SesionCajaMongoRepository } from './infrastructure/mongo/sesion-caja.mongo-repository';
import { MovimientoCajaMongoRepository } from './infrastructure/mongo/movimiento-caja.mongo-repository';
import type { VentasDelTurnoRepository } from './domain/repositories/ventas-del-turno.repository';
import { VentasDelTurnoPgRepository } from './infrastructure/postgres/ventas-del-turno.pg-repository';
import { VentasDelTurnoMongoRepository } from './infrastructure/mongo/ventas-del-turno.mongo-repository';
import { MovimientoCajaPgRepository } from './infrastructure/postgres/movimiento-caja.pg-repository';
import { SesionCajaPgRepository } from './infrastructure/postgres/sesion-caja.pg-repository';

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
    repositorio<SesionCajaRepository>(SESION_CAJA_REPOSITORY, SesionCajaMongoRepository, SesionCajaPgRepository),
    repositorio<MovimientoCajaRepository>(MOVIMIENTO_CAJA_REPOSITORY, MovimientoCajaMongoRepository, MovimientoCajaPgRepository),
    repositorio<VentasDelTurnoRepository>(VENTAS_DEL_TURNO_REPOSITORY, VentasDelTurnoMongoRepository, VentasDelTurnoPgRepository),
  ],
  // Los repositorios de turnos y movimientos los usa `sales` (cobrar, anular, modo sin conexión).
  exports: [CajaService, SESION_CAJA_REPOSITORY, MOVIMIENTO_CAJA_REPOSITORY],
})
export class CajaModule {}
