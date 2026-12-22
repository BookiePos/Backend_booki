import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import { Sale, SaleSchema } from './infrastructure/schemas/sale.schema';
import {
  SaleReturn,
  SaleReturnSchema,
} from './infrastructure/schemas/sale-return.schema';
import { Order, OrderSchema } from './infrastructure/schemas/order.schema';
import {
  Counter,
  CounterSchema,
} from './infrastructure/schemas/counter.schema';
import {
  FinanceReceivable,
  FinanceReceivableSchema,
} from '../finance/infrastructure/schemas/finance-receivable.schema';
import { SalesService } from './application/sales.service';
import { OfflineSalesService } from './application/offline-sales.service';
import {
  OfflineReservation,
  OfflineReservationSchema,
} from './infrastructure/schemas/offline-reservation.schema';
import {
  OfflineConflictRecord,
  OfflineConflictSchema,
} from './infrastructure/schemas/offline-conflict.schema';
import {
  OfflineSaleClaim,
  OfflineSaleClaimSchema,
} from './infrastructure/schemas/offline-sale-claim.schema';
import { SaleReturnsService } from './application/sale-returns.service';
import { NotasSinReferenciaService } from './application/notas-sin-referencia.service';
import { SaldoFavorService } from './application/saldo-favor.service';
import {
  SaldoFavorCliente,
  SaldoFavorClienteSchema,
  SaldoFavorMovimiento,
  SaldoFavorMovimientoSchema,
} from './infrastructure/schemas/saldo-favor.schema';
import {
  NotaSinReferencia,
  NotaSinReferenciaSchema,
} from './infrastructure/schemas/nota-sin-referencia.schema';
import { OrdersService } from './application/orders.service';
import { DocumentoFiscalVentaService } from './application/documento-fiscal-venta.service';
import { ContingenciaVentasService } from './application/contingencia-ventas.service';
import { NotaFiscalVentaService } from './application/nota-fiscal-venta.service';
import { PackagingService } from './application/packaging.service';
import { SalesController } from './infrastructure/sales.controller';
import { DevolucionesVaradasBarrido } from './application/devoluciones-varadas.barrido';
import { PlatformOrdersController } from './infrastructure/platform-orders.controller';
import { PlatformOrdersService } from './application/platform-orders.service';
import { PlatformSettlementsService } from './application/platform-settlements.service';
import {
  PlatformSettlement,
  PlatformSettlementSchema,
} from './infrastructure/schemas/platform-settlement.schema';
import { OrdersController } from './infrastructure/orders.controller';
import { InventoryModule } from '../inventory/inventory.module';
import { SedesModule } from '../sedes/sedes.module';
import { CatalogModule } from '../catalog/catalog.module';
import { DiscountsModule } from '../discounts/discounts.module';
import { CoreLedgerModule } from '../core-ledger/core-ledger.module';
import { TreasuryModule } from '../finance/treasury/treasury.module';
import { CustomersModule } from '../customers/customers.module';
import { CajaModule } from '../caja/caja.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { PayrollModule } from '../payroll/payroll.module';
import { CoreParamsModule } from '../core-params/core-params.module';
import { CoreTaxModule } from '../core-tax/core-tax.module';
import { ControlModule } from '../control/control.module';
import { CONTADOR_REPOSITORY } from './domain/repositories/contador.repository';
import { CUENTA_REPOSITORY } from './domain/repositories/cuenta.repository';
import { RESERVA_OFFLINE_REPOSITORY } from './domain/repositories/reserva-offline.repository';
import { RECLAMO_OFFLINE_REPOSITORY } from './domain/repositories/reclamo-offline.repository';
import { CONFLICTO_OFFLINE_REPOSITORY } from './domain/repositories/conflicto-offline.repository';
import { LIQUIDACION_PLATAFORMA_REPOSITORY } from './domain/repositories/liquidacion-plataforma.repository';
import {
  SALDO_FAVOR_CLIENTE_REPOSITORY,
  SALDO_FAVOR_MOVIMIENTO_REPOSITORY,
} from './domain/repositories/saldo-favor.repository';
import { NOTA_SIN_REFERENCIA_REPOSITORY } from './domain/repositories/nota-sin-referencia.repository';
import { DEVOLUCION_REPOSITORY } from './domain/repositories/devolucion.repository';
import { VENTA_REPOSITORY } from './domain/repositories/venta.repository';
import { CUENTA_COBRAR_REPOSITORY, type CuentaCobrarRepository } from '../finance/domain/repositories/cuenta-cobrar.repository';
import { CuentaCobrarMongoRepository } from '../finance/infrastructure/mongo/cuenta-cobrar.mongo-repository';
import { repositorio } from '../../shared/db/motor';
import { CuentaCobrarPgRepository } from '../finance/infrastructure/postgres/cuenta-cobrar.pg-repository';
import { ContadorMongoRepository } from './infrastructure/mongo/contador.mongo-repository';
import { CuentaMongoRepository } from './infrastructure/mongo/cuenta.mongo-repository';
import { ReservaOfflineMongoRepository } from './infrastructure/mongo/reserva-offline.mongo-repository';
import { ReclamoOfflineMongoRepository } from './infrastructure/mongo/reclamo-offline.mongo-repository';
import { ConflictoOfflineMongoRepository } from './infrastructure/mongo/conflicto-offline.mongo-repository';
import { LiquidacionPlataformaMongoRepository } from './infrastructure/mongo/liquidacion-plataforma.mongo-repository';
import {
  SaldoFavorClienteMongoRepository,
  SaldoFavorMovimientoMongoRepository,
} from './infrastructure/mongo/saldo-favor.mongo-repository';
import { NotaSinReferenciaMongoRepository } from './infrastructure/mongo/nota-sin-referencia.mongo-repository';
import { DevolucionMongoRepository } from './infrastructure/mongo/devolucion.mongo-repository';
import { VentaMongoRepository } from './infrastructure/mongo/venta.mongo-repository';

@Module({
  imports: [
    InventoryModule,
    SedesModule,
    CatalogModule,
    DiscountsModule,
    CoreLedgerModule,
    TreasuryModule,
    CustomersModule,
    // La devolución parcial saca la plata por la caja del turno.
    CajaModule,
    // La tarifa del domicilio la pone el servidor, nunca el navegador.
    DeliveryModule,
    PayrollModule,
    CoreParamsModule,
    // La tarifa vigente del INC sale del catálogo de impuestos.
    CoreTaxModule,
    // El giro del negocio cuando el token no trae el claim biztype.
    ControlModule,
    // Modelos referenciados por `populate`. Se registran aquí (mismo token que
    // en su módulo de origen → misma instancia cacheada por empresa) para poder
    // inyectarlos y pasarlos EXPLÍCITOS a populate: los modelos se compilan de
    // forma perezosa sobre la base de cada empresa, y si el referenciado aún no
    // lo estaba, mongoose lanzaba MissingSchemaError (500).
    TenantMongooseModule.forFeature([
      { name: Sale.name, schema: SaleSchema },
      { name: PlatformSettlement.name, schema: PlatformSettlementSchema },
      { name: SaleReturn.name, schema: SaleReturnSchema },
      // Fase 6C: descuentos sin referencia (NC 22 de la FEV).
      { name: NotaSinReferencia.name, schema: NotaSinReferenciaSchema },
      // Fase 6C: saldo a favor por cliente (2805) y su auxiliar.
      { name: SaldoFavorCliente.name, schema: SaldoFavorClienteSchema },
      { name: SaldoFavorMovimiento.name, schema: SaldoFavorMovimientoSchema },
      { name: Order.name, schema: OrderSchema },
      { name: Counter.name, schema: CounterSchema },
      { name: FinanceReceivable.name, schema: FinanceReceivableSchema },
      // Modo sin conexión (ítem 6.3).
      { name: OfflineReservation.name, schema: OfflineReservationSchema },
      { name: OfflineSaleClaim.name, schema: OfflineSaleClaimSchema },
      { name: OfflineConflictRecord.name, schema: OfflineConflictSchema },
    ]),
  ],
  controllers: [SalesController, OrdersController, PlatformOrdersController],
  providers: [
    DevolucionesVaradasBarrido,
    SalesService,
    OrdersService,
    SaleReturnsService,
    PackagingService,
    OfflineSalesService,
    PlatformOrdersService,
    DocumentoFiscalVentaService,
    // Fase 6B: la nota de la devolución y de la anulación, por el mismo puerto.
    NotaFiscalVentaService,
    // Fase 9: transcripción de contingencia (07/03) y sus notas en orden.
    ContingenciaVentasService,
    NotasSinReferenciaService,
    SaldoFavorService,
    PlatformSettlementsService,
    { provide: CONTADOR_REPOSITORY, useClass: ContadorMongoRepository },
    { provide: CUENTA_REPOSITORY, useClass: CuentaMongoRepository },
    { provide: RESERVA_OFFLINE_REPOSITORY, useClass: ReservaOfflineMongoRepository },
    { provide: RECLAMO_OFFLINE_REPOSITORY, useClass: ReclamoOfflineMongoRepository },
    { provide: CONFLICTO_OFFLINE_REPOSITORY, useClass: ConflictoOfflineMongoRepository },
    { provide: LIQUIDACION_PLATAFORMA_REPOSITORY, useClass: LiquidacionPlataformaMongoRepository },
    { provide: SALDO_FAVOR_CLIENTE_REPOSITORY, useClass: SaldoFavorClienteMongoRepository },
    { provide: SALDO_FAVOR_MOVIMIENTO_REPOSITORY, useClass: SaldoFavorMovimientoMongoRepository },
    { provide: NOTA_SIN_REFERENCIA_REPOSITORY, useClass: NotaSinReferenciaMongoRepository },
    { provide: DEVOLUCION_REPOSITORY, useClass: DevolucionMongoRepository },
    { provide: VENTA_REPOSITORY, useClass: VentaMongoRepository },
    // El fiado (CxC) es de finanzas, pero finanzas ya importa a ventas (el «Real»
    // lee ventas): importar FinanceModule aquí cerraría un ciclo. Se instancia el
    // mismo repositorio con el esquema registrado arriba (sin estado propio).
    repositorio<CuentaCobrarRepository>(CUENTA_COBRAR_REPOSITORY, CuentaCobrarMongoRepository, CuentaCobrarPgRepository),
  ],
  // CONTADOR_REPOSITORY: compras y producción toman sus consecutivos de aquí.
  exports: [SalesService, OrdersService, SaleReturnsService, DevolucionesVaradasBarrido, CONTADOR_REPOSITORY, VENTA_REPOSITORY],
})
export class SalesModule {}
