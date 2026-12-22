import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, text, uniqueIndex } from 'drizzle-orm/pg-core';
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
import type { RestaurantOrderStatus, TableStatus } from '../../domain/restaurant.constants';

/** `restaurant_tables`: mesas de un salón (Mongo `restaurant_tables`). */
export const restaurantTables = app
  .table(
    'restaurant_tables',
    {
      id: idPk(),
      businessId: businessId(),
      sedeId: ref('sede_id').notNull(),
      name: text('name').notNull(),
      zone: text('zone').notNull().default('Principal'),
      seats: integer('seats').notNull().default(4),
      status: text('status').$type<TableStatus>().notNull().default('free'),
      /** Comanda abierta en la mesa; `default: null` en Mongo, así que sale `null`. */
      currentOrderId: ref('current_order_id'),
      active: boolean('active').notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('restaurant_tables_business_sede_zone_name_idx').on(t.businessId, t.sedeId, t.zone, t.name),
      check('restaurant_tables_seats_check', sql`${t.seats} >= 1`),
      politicaEmpresa('restaurant_tables'),
    ],
  )
  .enableRLS();

/**
 * `restaurant_orders`: comandas (Mongo `restaurant_orders`). Los ítems van en la
 * hija `restaurant_order_items`: se agregan y se quitan uno a uno por su id
 * (`agregarItems`, `quitarItem`) y «enviar a cocina» los marca todos.
 */
export const restaurantOrders = app
  .table(
    'restaurant_orders',
    {
      id: idPk(),
      businessId: businessId(),
      /** Desempate del orden por fecha (oculto en el objeto devuelto). */
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      number: text('number').notNull(),
      sedeId: ref('sede_id').notNull(),
      tableId: ref('table_id').notNull(),
      tableName: text('table_name').notNull(),
      zone: text('zone'),
      guests: integer('guests').notNull().default(1),
      status: text('status').$type<RestaurantOrderStatus>().notNull().default('open'),
      subtotal: dinero('subtotal').notNull().default(0),
      incRate: dinero('inc_rate').notNull().default(8),
      incAmount: dinero('inc_amount').notNull().default(0),
      tipRate: dinero('tip_rate').notNull().default(10),
      tipAccepted: boolean('tip_accepted').notNull().default(true),
      tipAmount: dinero('tip_amount').notNull().default(0),
      total: dinero('total').notNull().default(0),
      waiterEmail: text('waiter_email').notNull(),
      posOrderId: ref('pos_order_id'),
      sentAt: fecha('sent_at'),
      billedAt: fecha('billed_at'),
      closedAt: fecha('closed_at'),
      cancelReason: text('cancel_reason'),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('restaurant_orders_business_number_uq').on(t.businessId, t.number),
      index('restaurant_orders_business_sede_status_idx').on(t.businessId, t.sedeId, t.status),
      index('restaurant_orders_business_created_idx').on(t.businessId, t.createdAt),
      check('restaurant_orders_guests_check', sql`${t.guests} >= 1`),
      check('restaurant_orders_subtotal_check', sql`${t.subtotal} >= 0`),
      check('restaurant_orders_inc_rate_check', sql`${t.incRate} >= 0`),
      check('restaurant_orders_inc_amount_check', sql`${t.incAmount} >= 0`),
      check('restaurant_orders_tip_rate_check', sql`${t.tipRate} >= 0`),
      check('restaurant_orders_tip_amount_check', sql`${t.tipAmount} >= 0`),
      check('restaurant_orders_total_check', sql`${t.total} >= 0`),
      politicaEmpresa('restaurant_orders'),
    ],
  )
  .enableRLS();

/** `restaurant_order_items` (hija): ítems de una comanda; `id` es el `_id` del subdocumento. */
export const restaurantOrderItems = app
  .table(
    'restaurant_order_items',
    {
      id: idPk(),
      businessId: businessId(),
      /** Orden en que se agregaron. */
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      orderId: ref('order_id').notNull(),
      productId: ref('product_id'),
      name: text('name').notNull(),
      qty: dinero('qty').notNull(),
      unitPrice: dinero('unit_price').notNull(),
      note: text('note'),
      station: text('station'),
      sentToKitchen: boolean('sent_to_kitchen').notNull().default(false),
    },
    (t) => [
      index('restaurant_order_items_business_order_idx').on(t.businessId, t.orderId),
      check('restaurant_order_items_qty_check', sql`${t.qty} >= 1`),
      check('restaurant_order_items_unit_price_check', sql`${t.unitPrice} >= 0`),
      politicaEmpresa('restaurant_order_items'),
    ],
  )
  .enableRLS();
