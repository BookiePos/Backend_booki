import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import {
  PurchaseOrder,
  PurchaseOrderSchema,
} from './infrastructure/schemas/purchase-order.schema';
import { FinanceModule } from '../finance/finance.module';
import { SalesModule } from '../sales/sales.module';
import { SedesModule } from '../sedes/sedes.module';
import { CoreAuthModule } from '../core-auth/core-auth.module';
import { ControlModule } from '../control/control.module';
import { CoreTaxModule } from '../core-tax/core-tax.module';
import { CoreLedgerModule } from '../core-ledger/core-ledger.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PurchasingService } from './application/purchasing.service';
import { PurchasingController } from './infrastructure/purchasing.controller';
import { ORDEN_COMPRA_REPOSITORY } from './domain/repositories/orden-compra.repository';
import { OrdenCompraMongoRepository } from './infrastructure/mongo/orden-compra.mongo-repository';
import { OrdenCompraPgRepository } from './infrastructure/postgres/orden-compra.pg-repository';
import { repositorio } from '../../shared/db/motor';
import type { OrdenCompraRepository } from './domain/repositories/orden-compra.repository';

@Module({
  imports: [
    CoreAuthModule,
    CoreTaxModule,
    CoreLedgerModule,
    InventoryModule,
    ControlModule,
    // Exportan los repositorios de cuentas por pagar (finanzas) y contadores
    // (ventas) que usa la recepción; SedesModule, el perfil fiscal de la sede.
    FinanceModule,
    SalesModule,
    SedesModule,
    TenantMongooseModule.forFeature([
      { name: PurchaseOrder.name, schema: PurchaseOrderSchema },
    ]),
  ],
  controllers: [PurchasingController],
  providers: [
    PurchasingService,
    repositorio<OrdenCompraRepository>(ORDEN_COMPRA_REPOSITORY, OrdenCompraMongoRepository, OrdenCompraPgRepository),
  ],
  exports: [PurchasingService, ORDEN_COMPRA_REPOSITORY],
})
export class PurchasingModule {}
