import { CoreLedgerModule } from '../core-ledger/core-ledger.module';
import { Module } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import { InventoryModule } from '../inventory/inventory.module';
import { CatalogModule } from '../catalog/catalog.module';
import {
  BillOfMaterials,
  BillOfMaterialsSchema,
} from './infrastructure/schemas/bill-of-materials.schema';
import {
  ProductionOrder,
  ProductionOrderSchema,
} from './infrastructure/schemas/production-order.schema';
import {
  Product,
  ProductSchema,
} from '../inventory/infrastructure/schemas/product.schema';
import { SalesModule } from '../sales/sales.module';
import { ProductionService } from './application/production.service';
import { RECETA_LOTE_REPOSITORY } from './domain/repositories/receta-lote.repository';
import { ORDEN_PRODUCCION_REPOSITORY } from './domain/repositories/orden-produccion.repository';
import { RecetaLoteMongoRepository } from './infrastructure/mongo/receta-lote.mongo-repository';
import { OrdenProduccionMongoRepository } from './infrastructure/mongo/orden-produccion.mongo-repository';
import { RecetaLotePgRepository } from './infrastructure/postgres/receta-lote.pg-repository';
import { OrdenProduccionPgRepository } from './infrastructure/postgres/orden-produccion.pg-repository';
import { repositorio } from '../../shared/db/motor';
import type { RecetaLoteRepository } from './domain/repositories/receta-lote.repository';
import type { OrdenProduccionRepository } from './domain/repositories/orden-produccion.repository';
import { ProductionController } from './infrastructure/production.controller';

/**
 * Producción: transforma insumos en terminados.
 *
 * Es el intermediario de ALGUNOS productos, no de todos:
 *
 *   Inventario ──────────────────────────────────────────► Productos
 *        └──────────────► Producción ─────────────────────────┘
 *
 * Lo que se compra ya hecho va derecho de Inventario a Productos y no pasa por
 * aquí. Lo que se fabrica sale de insumos del inventario, se convierte en un
 * terminado con su lote y su costo, y desde ahí se publica como vendible.
 *
 * Producción depende de Inventario y Catálogo, y NUNCA al revés. Es lo que los
 * mantiene ignorantes de las recetas: quien lleva el stock no tiene por qué
 * saber que algo se fabrica, solo que entró o salió.
 */
@Module({
  imports: [
    InventoryModule,
    // El cierre de una orden asienta los costos absorbidos (ítem 1.20).
    CoreLedgerModule,
    // El catálogo vendible es el otro extremo del puente: producción consulta
    // si el terminado ya se vende y puede publicarlo.
    CatalogModule,
    // Consecutivo OP-000001: el contador compartido lo exporta ventas.
    SalesModule,
    TenantMongooseModule.forFeature([
      { name: BillOfMaterials.name, schema: BillOfMaterialsSchema },
      { name: ProductionOrder.name, schema: ProductionOrderSchema },
      // Referenciado por `populate` en las recetas (mismo token que en
      // InventoryModule): se pasa explícito para no depender de que "Product"
      // ya esté compilado en la base de la empresa activa.
      { name: Product.name, schema: ProductSchema },
    ]),
  ],
  controllers: [ProductionController],
  providers: [
    ProductionService,
    repositorio<RecetaLoteRepository>(RECETA_LOTE_REPOSITORY, RecetaLoteMongoRepository, RecetaLotePgRepository),
    repositorio<OrdenProduccionRepository>(ORDEN_PRODUCCION_REPOSITORY, OrdenProduccionMongoRepository, OrdenProduccionPgRepository),
  ],
  exports: [ProductionService, RECETA_LOTE_REPOSITORY, ORDEN_PRODUCCION_REPOSITORY],
})
export class ProductionModule {}
