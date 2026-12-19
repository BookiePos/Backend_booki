import { Module, forwardRef } from '@nestjs/common';
import { TenantMongooseModule } from '../../shared/tenancy/tenant-mongoose.module';
import { CatalogModule } from '../catalog/catalog.module';
import {
  Product,
  ProductSchema,
} from './infrastructure/schemas/product.schema';
import {
  ProductCategory,
  ProductCategorySchema,
} from './infrastructure/schemas/product-category.schema';
import {
  StockItem,
  StockItemSchema,
} from './infrastructure/schemas/stock-item.schema';
import {
  StockLot,
  StockLotSchema,
} from './infrastructure/schemas/stock-lot.schema';
import {
  StockMovement,
  StockMovementSchema,
} from './infrastructure/schemas/stock-movement.schema';
import { ProductsService } from './application/products.service';
import { StockService } from './application/stock.service';
import { ProductMergeService } from './application/product-merge.service';
import { InventoryController } from './infrastructure/inventory.controller';
import { SedesModule } from '../sedes/sedes.module';
import { StorageModule } from '../../shared/storage/storage.module';
import { PRODUCTO_REPOSITORY } from './domain/repositories/producto.repository';
import { CATEGORIA_PRODUCTO_REPOSITORY } from './domain/repositories/categoria-producto.repository';
import { EXISTENCIA_REPOSITORY } from './domain/repositories/existencia.repository';
import { LOTE_REPOSITORY } from './domain/repositories/lote.repository';
import { MOVIMIENTO_REPOSITORY } from './domain/repositories/movimiento.repository';
import { FUSION_PRODUCTOS_REPOSITORY } from './domain/repositories/fusion-productos.repository';
import { TRANSACCION_INVENTARIO } from './domain/repositories/unidad-de-trabajo';
import { ProductoMongoRepository } from './infrastructure/mongo/producto.mongo-repository';
import { CategoriaProductoMongoRepository } from './infrastructure/mongo/categoria-producto.mongo-repository';
import { ExistenciaMongoRepository } from './infrastructure/mongo/existencia.mongo-repository';
import { LoteMongoRepository } from './infrastructure/mongo/lote.mongo-repository';
import { MovimientoMongoRepository } from './infrastructure/mongo/movimiento.mongo-repository';
import { FusionProductosMongoRepository } from './infrastructure/mongo/fusion-productos.mongo-repository';
import { TransaccionInventarioMongo } from './infrastructure/mongo/transaccion-inventario.mongo';

@Module({
  imports: [
    SedesModule,
    // Fotos de la ficha de inventario (las de los empaques, sobre todo).
    StorageModule,
    // forwardRef: el catálogo importa a su vez el inventario (ciclo controlado).
    // ProductsService usa CatalogService para reflejar en el POS los ítems con
    // precio de venta.
    forwardRef(() => CatalogModule),
    TenantMongooseModule.forFeature([
      { name: Product.name, schema: ProductSchema },
      { name: ProductCategory.name, schema: ProductCategorySchema },
      { name: StockItem.name, schema: StockItemSchema },
      { name: StockLot.name, schema: StockLotSchema },
      { name: StockMovement.name, schema: StockMovementSchema },
    ]),
  ],
  controllers: [InventoryController],
  providers: [
    ProductsService,
    StockService,
    ProductMergeService,
    { provide: PRODUCTO_REPOSITORY, useClass: ProductoMongoRepository },
    { provide: CATEGORIA_PRODUCTO_REPOSITORY, useClass: CategoriaProductoMongoRepository },
    { provide: EXISTENCIA_REPOSITORY, useClass: ExistenciaMongoRepository },
    { provide: LOTE_REPOSITORY, useClass: LoteMongoRepository },
    { provide: MOVIMIENTO_REPOSITORY, useClass: MovimientoMongoRepository },
    { provide: FUSION_PRODUCTOS_REPOSITORY, useClass: FusionProductosMongoRepository },
    { provide: TRANSACCION_INVENTARIO, useClass: TransaccionInventarioMongo },
  ],
  // EXISTENCIA_REPOSITORY: la lee `sales` para saber qué se puede vender.
  // PRODUCTO_REPOSITORY: lo lee finanzas (costo estándar) sin tocar el modelo.
  exports: [
    ProductsService,
    StockService,
    EXISTENCIA_REPOSITORY,
    PRODUCTO_REPOSITORY,
    CATEGORIA_PRODUCTO_REPOSITORY,
    LOTE_REPOSITORY,
    MOVIMIENTO_REPOSITORY,
  ],
})
export class InventoryModule {}
