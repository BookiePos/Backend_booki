import { sql } from 'drizzle-orm';
import { bigint, boolean, index, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  app,
  businessId,
  dinero,
  fecha,
  idPk,
  marcasDeTiempo,
  noVacio,
  politicaEmpresa,
  ref,
} from '../../../../shared/db/base';
import type { ItemType, MovementType } from '../../domain/inventory.constants';

/**
 * Tablas de empresa del inventario (`biz_<id>` en Mongo): `products`,
 * `product_categories`, `stock_items`, `stock_lots` y `stock_movements`.
 * Las propiedades TS llevan el nombre exacto del campo Mongo.
 */

export const productCategories = app
  .table(
    'product_categories',
    {
      id: idPk(),
      businessId: businessId(),
      name: text('name').notNull(),
      active: boolean('active').notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      // `name` único por empresa (en Mongo, `unique: true` dentro de la base de la empresa).
      uniqueIndex('product_categories_business_name_uq').on(t.businessId, t.name),
      index('product_categories_business_id_idx').on(t.businessId),
      noVacio('product_categories', t.name),
      politicaEmpresa('product_categories'),
    ],
  )
  .enableRLS();

export const products = app
  .table(
    'products',
    {
      id: idPk(),
      businessId: businessId(),
      sku: text('sku').notNull(),
      itemType: text('item_type').$type<ItemType>().notNull().default('product'),
      isPackaging: boolean('is_packaging').notNull().default(false),
      name: text('name').notNull(),
      brand: text('brand'),
      supplier: text('supplier'),
      supplierId: ref('supplier_id'),
      description: text('description'),
      categoryId: ref('category_id'),
      unit: text('unit').notNull().default('und'),
      weight: dinero('weight'),
      purchaseUnit: text('purchase_unit'),
      purchaseFactor: dinero('purchase_factor'),
      barcode: text('barcode'),
      perishable: boolean('perishable').notNull().default(false),
      trackLots: boolean('track_lots').notNull().default(false),
      shelfLifeDays: dinero('shelf_life_days'),
      expiresAt: fecha('expires_at'),
      minStock: dinero('min_stock').notNull().default(0),
      cost: dinero('cost').notNull().default(0),
      salePrice: dinero('sale_price'),
      imageUrl: text('image_url'),
      imagePathname: text('image_pathname'),
      active: boolean('active').notNull().default(true),
      mergedInto: ref('merged_into'),
      mergedAt: fecha('merged_at'),
      variantOf: ref('variant_of'),
      variantAttrs: jsonb('variant_attrs').$type<Record<string, string>>(),
      variantAxes: jsonb('variant_axes').$type<{ name: string; values: string[] }[]>(),
      ...marcasDeTiempo(),
    },
    (t) => [
      // SKU único por empresa (en Mongo, `unique: true` dentro de la base de la empresa).
      uniqueIndex('products_business_sku_uq').on(t.businessId, t.sku),
      index('products_business_id_idx').on(t.businessId),
      index('products_business_name_idx').on(t.businessId, t.name),
      index('products_business_barcode_idx').on(t.businessId, t.barcode).where(sql`${t.barcode} is not null`),
      index('products_business_variant_of_idx').on(t.businessId, t.variantOf).where(sql`${t.variantOf} is not null`),
      index('products_business_category_idx').on(t.businessId, t.categoryId),
      noVacio('products', t.sku),
      noVacio('products', t.name),
      noVacio('products', t.unit),
      politicaEmpresa('products'),
    ],
  )
  .enableRLS();

/** Existencia consolidada por producto y sede. */
export const stockItems = app
  .table(
    'stock_items',
    {
      id: idPk(),
      businessId: businessId(),
      productId: ref('product_id').notNull(),
      sedeId: ref('sede_id').notNull(),
      qty: dinero('qty').notNull().default(0),
      minStock: dinero('min_stock'),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('stock_items_business_product_sede_uq').on(t.businessId, t.productId, t.sedeId),
      index('stock_items_business_id_idx').on(t.businessId),
      index('stock_items_business_sede_idx').on(t.businessId, t.sedeId),
      politicaEmpresa('stock_items'),
    ],
  )
  .enableRLS();

export const stockLots = app
  .table(
    'stock_lots',
    {
      id: idPk(),
      businessId: businessId(),
      /**
       * Orden de inserción (el «natural» de Mongo, del que dependen el desempate
       * de FEFO y la paginación del kardex). `created_at` empata dentro de una
       * transacción y el id es aleatorio dentro del segundo: esta columna no.
       * La fase 4 debe copiar en orden de `_id` para conservarlo.
       */
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      productId: ref('product_id').notNull(),
      sedeId: ref('sede_id').notNull(),
      lotCode: text('lot_code').notNull(),
      supplier: text('supplier'),
      supplierId: ref('supplier_id'),
      expiresAt: fecha('expires_at'),
      qty: dinero('qty').notNull(),
      initialQty: dinero('initial_qty').notNull(),
      unitCost: dinero('unit_cost').notNull().default(0),
      receivedAt: fecha('received_at').notNull().defaultNow(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('stock_lots_business_id_idx').on(t.businessId),
      index('stock_lots_business_product_sede_exp_idx').on(t.businessId, t.productId, t.sedeId, t.expiresAt),
      index('stock_lots_business_sede_exp_idx').on(t.businessId, t.sedeId, t.expiresAt),
      noVacio('stock_lots', t.lotCode),
      politicaEmpresa('stock_lots'),
    ],
  )
  .enableRLS();

/** Kardex: registro inmutable de cada movimiento. */
export const stockMovements = app
  .table(
    'stock_movements',
    {
      id: idPk(),
      businessId: businessId(),
      /**
       * Orden de inserción (el «natural» de Mongo, del que dependen el desempate
       * de FEFO y la paginación del kardex). `created_at` empata dentro de una
       * transacción y el id es aleatorio dentro del segundo: esta columna no.
       * La fase 4 debe copiar en orden de `_id` para conservarlo.
       */
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      type: text('type').$type<MovementType>().notNull(),
      productId: ref('product_id').notNull(),
      sedeId: ref('sede_id').notNull(),
      lotId: ref('lot_id'),
      delta: dinero('delta').notNull(),
      balanceAfter: dinero('balance_after').notNull(),
      unitCost: dinero('unit_cost'),
      reason: text('reason'),
      note: text('note'),
      transferGroupId: text('transfer_group_id'),
      userId: text('user_id').notNull(),
      userEmail: text('user_email'),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('stock_movements_business_id_idx').on(t.businessId),
      index('stock_movements_business_sede_created_idx').on(t.businessId, t.sedeId, t.createdAt),
      index('stock_movements_business_product_sede_created_idx').on(t.businessId, t.productId, t.sedeId, t.createdAt),
      index('stock_movements_business_lot_idx').on(t.businessId, t.lotId),
      noVacio('stock_movements', t.userId),
      politicaEmpresa('stock_movements'),
    ],
  )
  .enableRLS();
