import { Module, forwardRef } from '@nestjs/common';
import { repositorio } from '../../shared/db/motor';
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
import { PRODUCTO_REPOSITORY, type ProductoRepository } from './domain/repositories/producto.repository';
import { CATEGORIA_PRODUCTO_REPOSITORY, type CategoriaProductoRepository } from './domain/repositories/categoria-producto.repository';
import { EXISTENCIA_REPOSITORY, type ExistenciaRepository } from './domain/repositories/existencia.repository';
import { LOTE_REPOSITORY, type LoteRepository } from './domain/repositories/lote.repository';
import { MOVIMIENTO_REPOSITORY, type MovimientoRepository } from './domain/repositories/movimiento.repository';
import { TRANSACCION_INVENTARIO, type TransaccionInventario } from './domain/repositories/unidad-de-trabajo';
import { FUSION_PRODUCTOS_REPOSITORY, type FusionProductosRepository } from './domain/repositories/fusion-productos.repository';
import { FusionProductosPgRepository } from './infrastructure/postgres/fusion-productos.pg-repository';
import { ProductoMongoRepository } from './infrastructure/mongo/producto.mongo-repository';
import { CategoriaProductoMongoRepository } from './infrastructure/mongo/categoria-producto.mongo-repository';
import { ExistenciaMongoRepository } from './infrastructure/mongo/existencia.mongo-repository';
import { LoteMongoRepository } from './infrastructure/mongo/lote.mongo-repository';
import { MovimientoMongoRepository } from './infrastructure/mongo/movimiento.mongo-repository';
import { FusionProductosMongoRepository } from './infrastructure/mongo/fusion-productos.mongo-repository';
import { TransaccionInventarioMongo } from './infrastructure/mongo/transaccion-inventario.mongo';
import { ProductoPgRepository } from './infrastructure/postgres/producto.pg-repository';
import { CategoriaProductoPgRepository } from './infrastructure/postgres/categoria-producto.pg-repository';
import { ExistenciaPgRepository } from './infrastructure/postgres/existencia.pg-repository';
import { LotePgRepository } from './infrastructure/postgres/lote.pg-repository';
import { MovimientoPgRepository } from './infrastructure/postgres/movimiento.pg-repository';
import { TransaccionInventarioPg } from './infrastructure/postgres/unidad-pg';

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
    repositorio<ProductoRepository>(PRODUCTO_REPOSITORY, ProductoMongoRepository, ProductoPgRepository),
    repositorio<CategoriaProductoRepository>(CATEGORIA_PRODUCTO_REPOSITORY, CategoriaProductoMongoRepository, CategoriaProductoPgRepository),
    repositorio<ExistenciaRepository>(EXISTENCIA_REPOSITORY, ExistenciaMongoRepository, ExistenciaPgRepository),
    repositorio<LoteRepository>(LOTE_REPOSITORY, LoteMongoRepository, LotePgRepository),
    repositorio<MovimientoRepository>(MOVIMIENTO_REPOSITORY, MovimientoMongoRepository, MovimientoPgRepository),
    // Fusión: repunta referencias en catálogo, recetas, compras, producción, facturas y alias.
    repositorio<FusionProductosRepository>(FUSION_PRODUCTOS_REPOSITORY, FusionProductosMongoRepository, FusionProductosPgRepository),
    repositorio<TransaccionInventario>(TRANSACCION_INVENTARIO, TransaccionInventarioMongo, TransaccionInventarioPg),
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
