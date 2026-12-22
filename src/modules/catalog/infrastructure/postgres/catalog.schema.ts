import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { app, businessId, dinero, idPk, marcasDeTiempo, politicaEmpresa, ref, noVacio } from '../../../../shared/db/base';
import type { CatalogSourceType, IvaRate, IvaType, TratamientoFiscal } from '../../domain/catalog.constants';

/**
 * Tablas de empresa del catálogo (`biz_<id>.catalog_products` y `price_lists` en
 * Mongo). Las propiedades TS llevan el nombre exacto del campo Mongo. `seq`
 * (identity) es el desempate estable de los listados por nombre.
 *
 * Hijas (Mongo las embebía), cada una con su `business_id` (RLS no sigue llaves
 * foráneas):
 *  - `catalog_product_lines`: receta y empaque de un vendible. Se separan en
 *    tabla porque se consultan por ingrediente (la fusión de productos de
 *    inventario reapunta `product_id` de TODAS las recetas con un solo
 *    `update`, y «qué vendibles gastan este ítem» es un índice, no un barrido
 *    de documentos) y porque son lo que descuenta inventario al vender.
 *  - `price_list_items`: precios pactados de una lista. Se resuelven por
 *    producto («el precio de este vendible en esta lista») y por cantidad
 *    mínima, y se limpian al borrar un vendible.
 * Lo que siempre se lee entero con su padre y no se filtra (nada en este
 * módulo) iría en `jsonb`.
 */

/** `catalog_products`: producto vendible del POS. */
export const catalogProducts = app
  .table(
    'catalog_products',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      sku: text('sku').notNull(),
      name: text('name').notNull(),
      description: text('description'),
      categoryId: ref('category_id'),
      salePrice: dinero('sale_price').notNull().default(0),
      ivaRate: integer('iva_rate').$type<IvaRate>().notNull().default(19),
      ivaType: text('iva_type').$type<IvaType>().notNull().default('gravado'),
      tratamientoFiscal: text('tratamiento_fiscal').$type<TratamientoFiscal>(),
      bolsaPlastica: boolean('bolsa_plastica').notNull().default(false),
      sourceType: text('source_type').$type<CatalogSourceType>().notNull().default('inventory'),
      inventoryProductId: ref('inventory_product_id'),
      qtyPerUnit: dinero('qty_per_unit').default(1),
      laborCost: dinero('labor_cost').notNull().default(0),
      packagingCost: dinero('packaging_cost').notNull().default(0),
      imageUrl: text('image_url'),
      imagePathname: text('image_pathname'),
      active: boolean('active').notNull().default(true),
      autoFromInventory: boolean('auto_from_inventory').notNull().default(false),
      ...marcasDeTiempo(),
    },
    (t) => [
      noVacio('catalog_products', t.sku),
      noVacio('catalog_products', t.name),
      uniqueIndex('catalog_products_business_sku_uq').on(t.businessId, t.sku),
      index('catalog_products_business_name_idx').on(t.businessId, t.name),
      index('catalog_products_business_inventory_idx')
        .on(t.businessId, t.inventoryProductId)
        .where(sql`${t.inventoryProductId} is not null`),
      check('catalog_products_sale_price_check', sql`${t.salePrice} >= 0`),
      check('catalog_products_qty_per_unit_check', sql`${t.qtyPerUnit} is null or ${t.qtyPerUnit} >= 0`),
      check('catalog_products_labor_cost_check', sql`${t.laborCost} >= 0`),
      check('catalog_products_packaging_cost_check', sql`${t.packagingCost} >= 0`),
      politicaEmpresa('catalog_products'),
    ],
  )
  .enableRLS();

/** `catalog_product_lines` (hija): ingredientes (`recipe`) y empaque (`packaging`) de un vendible. */
export const catalogProductLines = app
  .table(
    'catalog_product_lines',
    {
      id: idPk(),
      businessId: businessId(),
      catalogProductId: ref('catalog_product_id').notNull(),
      kind: text('kind').$type<'recipe' | 'packaging'>().notNull(),
      /** Orden dentro de su lista (el del arreglo de Mongo). */
      position: integer('position').notNull(),
      /** Ítem de inventario que se consume. */
      productId: ref('product_id').notNull(),
      qty: dinero('qty').notNull(),
    },
    (t) => [
      index('catalog_product_lines_business_parent_idx').on(t.businessId, t.catalogProductId, t.kind, t.position),
      index('catalog_product_lines_business_product_idx').on(t.businessId, t.productId),
      check('catalog_product_lines_qty_check', sql`${t.qty} >= 0`),
      politicaEmpresa('catalog_product_lines'),
    ],
  )
  .enableRLS();

/** `price_lists`: listas de precios (mayorista, detal, distribuidor). */
export const priceLists = app
  .table(
    'price_lists',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      name: text('name').notNull(),
      description: text('description'),
      discountPercent: dinero('discount_percent').notNull().default(0),
      active: boolean('active').notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      noVacio('price_lists', t.name),
      index('price_lists_business_name_idx').on(t.businessId, t.name),
      check('price_lists_discount_percent_check', sql`${t.discountPercent} between 0 and 100`),
      politicaEmpresa('price_lists'),
    ],
  )
  .enableRLS();

/** `price_list_items` (hija): un precio pactado de un vendible dentro de una lista (con cantidad mínima opcional). */
export const priceListItems = app
  .table(
    'price_list_items',
    {
      id: idPk(),
      businessId: businessId(),
      priceListId: ref('price_list_id').notNull(),
      /** Orden dentro de la lista (el del arreglo de Mongo). */
      position: integer('position').notNull(),
      catalogProductId: ref('catalog_product_id').notNull(),
      price: dinero('price').notNull(),
      minQty: dinero('min_qty'),
    },
    (t) => [
      index('price_list_items_business_list_idx').on(t.businessId, t.priceListId, t.position),
      index('price_list_items_business_product_idx').on(t.businessId, t.catalogProductId),
      check('price_list_items_price_check', sql`${t.price} >= 0`),
      check('price_list_items_min_qty_check', sql`${t.minQty} is null or ${t.minQty} >= 0`),
      politicaEmpresa('price_list_items'),
    ],
  )
  .enableRLS();
