import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import { Sale, SaleSchema } from '../sales/infrastructure/schemas/sale.schema';
import {
  SaleReturn,
  SaleReturnSchema,
} from '../sales/infrastructure/schemas/sale-return.schema';
import { CoreAuthModule } from '../core-auth/core-auth.module';
import { CoreLedgerModule } from '../core-ledger/core-ledger.module';
import { InventoryModule } from '../inventory/inventory.module';
import { ProductionModule } from '../production/production.module';
import { SalesModule } from '../sales/sales.module';
import { ReportsService } from './application/reports.service';
import { TraceabilityService } from './application/traceability.service';
import { repositorio } from '../../shared/db/motor';
import {
  VENTAS_REPORTE_REPOSITORY,
  type VentasReporteRepository,
} from './domain/repositories/ventas-reporte.repository';
import { VentasReportePgRepository } from './infrastructure/postgres/ventas-reporte.pg-repository';
import { VentasReporteMongoRepository } from './infrastructure/mongo/ventas-reporte.mongo-repository';
import { ReportsController } from './infrastructure/reports.controller';

@Module({
  imports: [
    CoreAuthModule,
    CoreLedgerModule,
    // La trazabilidad lee lotes, kardex, fichas, ventas y órdenes por los
    // repositorios de sus módulos (ninguno importa a este: no hay ciclo).
    InventoryModule,
    ProductionModule,
    SalesModule,
    // Solo los esquemas de los agregados del reporte de ventas, que viven aquí.
    TenantMongooseModule.forFeature([
      { name: Sale.name, schema: SaleSchema },
      { name: SaleReturn.name, schema: SaleReturnSchema },
    ]),
  ],
  controllers: [ReportsController],
  providers: [
    ReportsService,
    TraceabilityService,
    repositorio<VentasReporteRepository>(VENTAS_REPORTE_REPOSITORY, VentasReporteMongoRepository, VentasReportePgRepository),
  ],
  exports: [ReportsService, TraceabilityService],
})
export class CoreReportsModule {}
