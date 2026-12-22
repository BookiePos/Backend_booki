import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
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
import type { RenglonRecepcionData } from '../../domain/compras';
import type { PurchaseOrderStatus } from '../../domain/purchasing.constants';

/**
 * `purchase_orders`: órdenes de compra (Mongo `purchase_orders`).
 *
 * Renglones y recepciones van en tablas hijas (con su `business_id`):
 *   * `purchase_order_lines`: `reservarAvance` suma `qtyReceived` de UN renglón
 *     con una condición (`$inc` + `$lte`); como fila propia es un `update … where`
 *     atómico sobre esa fila, sin reescribir la orden;
 *   * `purchase_order_receipts`: se AGREGAN una a una (`$push`) y cada una tiene
 *     id propio (es el `sourceId` de su asiento).
 */
export const purchaseOrders = app
  .table(
    'purchase_orders',
    {
      id: idPk(),
      businessId: businessId(),
      /** Desempate del orden por fecha (oculto en el objeto devuelto). */
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      number: text('number').notNull(),
      sedeId: ref('sede_id').notNull(),
      supplierId: ref('supplier_id'),
      supplierName: text('supplier_name').notNull(),
      status: text('status').$type<PurchaseOrderStatus>().notNull().default('draft'),
      issueDate: text('issue_date').notNull(),
      expectedDate: text('expected_date'),
      subtotal: dinero('subtotal').notNull().default(0),
      taxAmount: dinero('tax_amount').notNull().default(0),
      total: dinero('total').notNull().default(0),
      note: text('note'),
      createdByEmail: text('created_by_email').notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('purchase_orders_business_number_uq').on(t.businessId, t.number),
      index('purchase_orders_business_sede_status_idx').on(t.businessId, t.sedeId, t.status),
      index('purchase_orders_business_created_idx').on(t.businessId, t.createdAt),
      check('purchase_orders_subtotal_check', sql`${t.subtotal} >= 0`),
      check('purchase_orders_tax_check', sql`${t.taxAmount} >= 0`),
      check('purchase_orders_total_check', sql`${t.total} >= 0`),
      politicaEmpresa('purchase_orders'),
    ],
  )
  .enableRLS();

/** `purchase_order_lines` (hija): renglones de una orden, en el orden de `line_index`. */
export const purchaseOrderLines = app
  .table(
    'purchase_order_lines',
    {
      id: idPk(),
      businessId: businessId(),
      orderId: ref('order_id').notNull(),
      /** Posición del renglón en la orden: es como lo nombran `reservarAvance` y la recepción. */
      lineIndex: integer('line_index').notNull(),
      productId: ref('product_id'),
      description: text('description').notNull(),
      qty: dinero('qty').notNull(),
      // Sin check: lo mueven `$inc` (reservar/devolver), que en Mongo no validaba `min`.
      qtyReceived: dinero('qty_received').notNull().default(0),
      unitCost: dinero('unit_cost').notNull(),
      inPurchaseUnits: boolean('in_purchase_units').notNull().default(false),
      purchaseUnit: text('purchase_unit'),
      purchaseFactor: dinero('purchase_factor'),
      taxCode: text('tax_code'),
      subtotal: dinero('subtotal').notNull(),
      taxAmount: dinero('tax_amount').notNull().default(0),
    },
    (t) => [
      uniqueIndex('purchase_order_lines_order_idx_uq').on(t.businessId, t.orderId, t.lineIndex),
      index('purchase_order_lines_business_product_idx').on(t.businessId, t.productId),
      check('purchase_order_lines_qty_check', sql`${t.qty} >= 0`),
      check('purchase_order_lines_unit_cost_check', sql`${t.unitCost} >= 0`),
      check('purchase_order_lines_factor_check', sql`${t.purchaseFactor} >= 0`),
      check('purchase_order_lines_subtotal_check', sql`${t.subtotal} >= 0`),
      check('purchase_order_lines_tax_check', sql`${t.taxAmount} >= 0`),
      politicaEmpresa('purchase_order_lines'),
    ],
  )
  .enableRLS();

/**
 * `purchase_order_receipts` (hija): recepciones de una orden. El `id` es el de la
 * recepción (el `sourceId` de su asiento). Los renglones recibidos siempre se
 * leen enteros con la recepción y nadie los suma ni filtra en SQL: `jsonb`.
 */
export const purchaseOrderReceipts = app
  .table(
    'purchase_order_receipts',
    {
      id: idPk(),
      businessId: businessId(),
      /** Orden de llegada (el `$push` de Mongo conservaba el orden). */
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      orderId: ref('order_id').notNull(),
      date: text('date').notNull(),
      lines: jsonb('lines').$type<RenglonRecepcionData[]>().notNull(),
      note: text('note'),
      userEmail: text('user_email').notNull(),
      payableId: ref('payable_id'),
      /** `at` de Mongo (`createdAt` renombrado). */
      at: fecha('at').notNull().defaultNow(),
    },
    (t) => [index('purchase_order_receipts_business_order_idx').on(t.businessId, t.orderId), politicaEmpresa('purchase_order_receipts')],
  )
  .enableRLS();
