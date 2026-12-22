import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  app,
  businessId,
  dinero,
  fecha,
  idPk,
  marcasDeTiempo,
  politicaEmpresa,
  ref,
} from '../../../../shared/db/base';
import type { ProductionOrderStatus } from '../../domain/production.constants';
import type { RecetaLineaNueva, RenglonOrdenData } from '../../domain/produccion';

/**
 * `bom_recipes`: recetas de lote (Mongo `bom_recipes`). Una por terminado.
 *
 * Los insumos van en `jsonb` (`lines`): la receta siempre se lee y se reescribe
 * entera, ningún repositorio los suma ni los filtra en SQL, y el servicio resuelve
 * el ítem de cada insumo contra `products` por id. Una tabla hija solo añadiría
 * joins sin que nadie consulte «recetas que usan el insumo X».
 */
export const bomRecipes = app
  .table(
    'bom_recipes',
    {
      id: idPk(),
      businessId: businessId(),
      productId: ref('product_id').notNull(),
      name: text('name').notNull(),
      outputQty: dinero('output_qty').notNull().default(1),
      lines: jsonb('lines').$type<RecetaLineaNueva[]>().notNull().default(sql`'[]'::jsonb`),
      extraCost: dinero('extra_cost').notNull().default(0),
      packagingCost: dinero('packaging_cost').notNull().default(0),
      note: text('note'),
      active: boolean('active').notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      // Un terminado, una receta (en Mongo `unique: true` dentro de la base de la empresa).
      uniqueIndex('bom_recipes_business_product_uq').on(t.businessId, t.productId),
      index('bom_recipes_business_name_idx').on(t.businessId, t.name),
      check('bom_recipes_output_qty_check', sql`${t.outputQty} >= 0`),
      check('bom_recipes_extra_cost_check', sql`${t.extraCost} >= 0`),
      check('bom_recipes_packaging_cost_check', sql`${t.packagingCost} >= 0`),
      politicaEmpresa('bom_recipes'),
    ],
  )
  .enableRLS();

/**
 * `production_orders`: órdenes de producción (Mongo `production_orders`).
 *
 * Los insumos y sus consumos (`lines`, con `qtyConsumed`, `unitCost`, `subtotal`)
 * van en `jsonb`: siempre se leen enteros con la orden, nadie los suma ni filtra
 * en SQL, y el cierre los fija bajo el candado de la fila de la orden (el estado
 * abierto), no renglón a renglón.
 */
export const productionOrders = app
  .table(
    'production_orders',
    {
      id: idPk(),
      businessId: businessId(),
      /** Desempate del orden por fecha (oculto en el objeto devuelto). */
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      number: text('number').notNull(),
      sedeId: ref('sede_id').notNull(),
      status: text('status').$type<ProductionOrderStatus>().notNull().default('draft'),
      date: text('date').notNull(),
      bomId: ref('bom_id'),
      productId: ref('product_id').notNull(),
      productName: text('product_name').notNull(),
      unit: text('unit').notNull(),
      plannedQty: dinero('planned_qty').notNull(),
      producedQty: dinero('produced_qty').notNull().default(0),
      lines: jsonb('lines').$type<RenglonOrdenData[]>().notNull().default(sql`'[]'::jsonb`),
      extraCost: dinero('extra_cost').notNull().default(0),
      packagingCost: dinero('packaging_cost').notNull().default(0),
      materialsCost: dinero('materials_cost').notNull().default(0),
      totalCost: dinero('total_cost').notNull().default(0),
      unitCost: dinero('unit_cost').notNull().default(0),
      lotCode: text('lot_code'),
      expiresAt: text('expires_at'),
      note: text('note'),
      createdByEmail: text('created_by_email').notNull(),
      completedAt: fecha('completed_at'),
      completedByEmail: text('completed_by_email'),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('production_orders_business_number_uq').on(t.businessId, t.number),
      index('production_orders_business_sede_status_idx').on(t.businessId, t.sedeId, t.status),
      index('production_orders_business_created_idx').on(t.businessId, t.createdAt),
      index('production_orders_business_product_status_idx').on(t.businessId, t.productId, t.status),
      check('production_orders_planned_check', sql`${t.plannedQty} >= 0`),
      check('production_orders_produced_check', sql`${t.producedQty} >= 0`),
      check('production_orders_extra_cost_check', sql`${t.extraCost} >= 0`),
      check('production_orders_packaging_cost_check', sql`${t.packagingCost} >= 0`),
      check('production_orders_materials_cost_check', sql`${t.materialsCost} >= 0`),
      check('production_orders_total_cost_check', sql`${t.totalCost} >= 0`),
      check('production_orders_unit_cost_check', sql`${t.unitCost} >= 0`),
      politicaEmpresa('production_orders'),
    ],
  )
  .enableRLS();
