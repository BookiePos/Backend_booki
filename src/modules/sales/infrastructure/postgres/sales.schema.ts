import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { app, businessId, dinero, fecha, idPk, marcasDeTiempo, noVacio, politicaEmpresa, ref } from '../../../../shared/db/base';
import type { CuentaData } from '../../domain/cuenta';
import type { ComponenteDevolucionData, LineaDevolucionData } from '../../domain/devolucion';
import type {
  ClienteVentaData,
  DescuentoVentaData,
  DomicilioVentaData,
  EmpaqueVentaData,
  LoteConsumidoData,
  PagoVentaData,
  ParteDePagoData,
  VendedorVentaData,
} from '../../domain/venta';

/**
 * Esquema Postgres de ventas. Criterio para elegir tabla hija o `jsonb`:
 *
 *  - tabla hija (con su propio `business_id`) si el repositorio FILTRA o SUMA
 *    por esa lista: las líneas de la venta (los impuestos por línea los suman
 *    las vistas de finanzas), los componentes y sus lotes (`listarQueConsumieronLote`
 *    busca por lote) y los faltantes offline (se filtran por estado y se
 *    cambian de estado uno a uno con candados);
 *  - `jsonb` si el objeto siempre se lee entero junto a su fila (pago, cliente,
 *    vendedor, domicilio, empaque, líneas de una cuenta o de una devolución…).
 *
 * Los subobjetos que SÍ se consultan por dentro (`platform`, `documentoFiscal`,
 * `offlineOverride`) van aplanados en columnas: la propiedad TS conserva el
 * nombre del campo Mongo cuando es un campo plano; en los aplanados el
 * repositorio rearma el objeto.
 */

/** Desempate determinista por orden de inserción (`created_at` empata dentro de una transacción). */
const seq = () => bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity();

/** Venta del POS (`sales` en Mongo). */
export const sales = app
  .table(
    'sales',
    {
      id: idPk(),
      businessId: businessId(),
      saleNumber: text('sale_number').notNull(),
      sedeId: ref('sede_id').notNull(),
      cashierId: text('cashier_id').notNull(),
      cashierEmail: text('cashier_email').notNull(),
      cashierName: text('cashier_name'),
      seller: jsonb('seller').$type<VendedorVentaData>(),
      status: text('status').notNull().default('completed'),
      /** Empaque con el que salió: se lee entero con la venta. */
      packaging: jsonb('packaging').$type<EmpaqueVentaData[]>().notNull().default([]),
      packagingExplicit: boolean('packaging_explicit').notNull().default(false),
      subtotal: dinero('subtotal').notNull(),
      discount: jsonb('discount').$type<DescuentoVentaData>(),
      discountTotal: dinero('discount_total').notNull().default(0),
      taxableBase: dinero('taxable_base').notNull().default(0),
      taxTotal: dinero('tax_total').notNull().default(0),
      total: dinero('total').notNull(),
      bagTaxTotal: dinero('bag_tax_total').notNull().default(0),
      tip: dinero('tip').notNull().default(0),
      orderType: text('order_type').notNull().default('mostrador'),
      deliveryFee: dinero('delivery_fee').notNull().default(0),
      deliveryTaxKind: text('delivery_tax_kind'),
      deliveryTaxRate: dinero('delivery_tax_rate'),
      deliveryTaxBase: dinero('delivery_tax_base'),
      deliveryTax: dinero('delivery_tax'),
      /** Entrega a domicilio: siempre entera con la venta (las fechas viajan como texto ISO). */
      delivery: jsonb('delivery').$type<DomicilioVentaData>(),
      payment: jsonb('payment').$type<PagoVentaData>().notNull(),
      payments: jsonb('payments').$type<ParteDePagoData[]>(),
      customer: jsonb('customer').$type<ClienteVentaData>(),
      customerId: ref('customer_id'),
      cajaSessionId: ref('caja_session_id'),
      orderId: ref('order_id'),
      /** Llave de cobro offline (UUID del terminal): única por empresa. */
      offlineId: text('offline_id'),
      soldAt: fecha('sold_at'),
      offlineTurnoOrigenId: ref('offline_turno_origen_id'),
      // offlineOverride aplanado (los faltantes van en `sale_faltantes`).
      offlineOverrideByUserId: text('offline_override_by_user_id'),
      offlineOverrideByEmail: text('offline_override_by_email'),
      offlineOverrideAt: fecha('offline_override_at'),
      /** Candado de la regularización (una a la vez por venta). */
      offlineOverrideRegularizandoAt: fecha('offline_override_regularizando_at'),
      // platform aplanado.
      platformCode: text('platform_code'),
      platformExternalId: text('platform_external_id'),
      platformOrderedAt: text('platform_ordered_at'),
      platformAccountingDate: text('platform_accounting_date'),
      platformCommissionEstimate: dinero('platform_commission_estimate'),
      platformSettlementId: ref('platform_settlement_id'),
      // documentoFiscal aplanado.
      documentoFiscalSolicitado: text('documento_fiscal_solicitado'),
      documentoFiscalEstado: text('documento_fiscal_estado'),
      documentoFiscalDocumentoId: text('documento_fiscal_documento_id'),
      documentoFiscalTipo: text('documento_fiscal_tipo'),
      documentoFiscalFullNumber: text('documento_fiscal_full_number'),
      documentoFiscalCude: text('documento_fiscal_cude'),
      documentoFiscalQrUrl: text('documento_fiscal_qr_url'),
      documentoFiscalDianStatus: text('documento_fiscal_dian_status'),
      documentoFiscalError: text('documento_fiscal_error'),
      notaAnulacion: jsonb('nota_anulacion').$type<Record<string, unknown>>(),
      seq: seq(),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('sales_business_sede_numero_uq').on(t.businessId, t.sedeId, t.saleNumber),
      index('sales_business_sede_creada_idx').on(t.businessId, t.sedeId, sql`${t.createdAt} desc`),
      uniqueIndex('sales_llave_de_cobro_uq')
        .on(t.businessId, t.offlineId)
        .where(sql`${t.offlineId} is not null`),
      // Un pedido de plataforma vive una sola vez entre las completadas.
      uniqueIndex('sales_pedido_plataforma_unico')
        .on(t.businessId, t.platformCode, t.platformExternalId)
        .where(sql`${t.platformExternalId} is not null and ${t.status} = 'completed'`),
      index('sales_plataforma_liquidacion_idx')
        .on(t.businessId, t.sedeId, t.platformCode, t.platformSettlementId, sql`${t.createdAt} desc`)
        .where(sql`${t.platformCode} is not null`),
      index('sales_business_caja_idx').on(t.businessId, t.cajaSessionId),
      check('sales_importes_no_negativos', sql`(${t.subtotal} is null or ${t.subtotal} >= 0) and (${t.discountTotal} is null or ${t.discountTotal} >= 0) and (${t.taxableBase} is null or ${t.taxableBase} >= 0) and (${t.taxTotal} is null or ${t.taxTotal} >= 0) and (${t.total} is null or ${t.total} >= 0) and (${t.bagTaxTotal} is null or ${t.bagTaxTotal} >= 0) and (${t.tip} is null or ${t.tip} >= 0) and (${t.deliveryFee} is null or ${t.deliveryFee} >= 0) and (${t.deliveryTaxRate} is null or ${t.deliveryTaxRate} >= 0) and (${t.deliveryTaxBase} is null or ${t.deliveryTaxBase} >= 0) and (${t.deliveryTax} is null or ${t.deliveryTax} >= 0) and (${t.platformCommissionEstimate} is null or ${t.platformCommissionEstimate} >= 0)`), noVacio('sales', t.saleNumber),
      noVacio('sales', t.cashierId),
      noVacio('sales', t.cashierEmail),
      noVacio('sales', t.offlineOverrideByUserId),
      noVacio('sales', t.platformExternalId),
      politicaEmpresa('sales'),
    ],
  )
  .enableRLS();

/** Líneas de la venta (`lines` embebido en Mongo). */
export const saleLines = app
  .table(
    'sale_lines',
    {
      id: idPk(),
      businessId: businessId(),
      saleId: ref('sale_id').notNull(),
      /** Posición dentro de la venta: conserva el orden del arreglo. */
      position: integer('position').notNull(),
      productId: ref('product_id').notNull(),
      sku: text('sku').notNull(),
      name: text('name').notNull(),
      unit: text('unit').notNull(),
      qty: dinero('qty').notNull(),
      unitPrice: dinero('unit_price').notNull(),
      lineTotal: dinero('line_total').notNull(),
      discountAmount: dinero('discount_amount').notNull().default(0),
      discountName: text('discount_name'),
      ivaRate: dinero('iva_rate').notNull().default(0),
      taxKind: text('tax_kind').notNull().default('iva'),
      taxRate: dinero('tax_rate').notNull().default(0),
      taxTreatment: text('tax_treatment'),
      taxBase: dinero('tax_base').notNull().default(0),
      taxAmount: dinero('tax_amount').notNull().default(0),
      bagTaxUnit: dinero('bag_tax_unit'),
      bagTax: dinero('bag_tax'),
      /** Vestigial (la trazabilidad vive en `components`): se guarda tal cual. */
      consumedLots: jsonb('consumed_lots').$type<LoteConsumidoData[]>().notNull().default([]),
    },
    (t) => [
      uniqueIndex('sale_lines_sale_position_uq').on(t.businessId, t.saleId, t.position),
      index('sale_lines_business_product_idx').on(t.businessId, t.productId),
      check('sale_lines_importes_no_negativos', sql`(${t.qty} is null or ${t.qty} >= 0) and (${t.unitPrice} is null or ${t.unitPrice} >= 0) and (${t.lineTotal} is null or ${t.lineTotal} >= 0) and (${t.discountAmount} is null or ${t.discountAmount} >= 0) and (${t.ivaRate} is null or ${t.ivaRate} >= 0) and (${t.taxRate} is null or ${t.taxRate} >= 0) and (${t.taxBase} is null or ${t.taxBase} >= 0) and (${t.taxAmount} is null or ${t.taxAmount} >= 0) and (${t.bagTaxUnit} is null or ${t.bagTaxUnit} >= 0) and (${t.bagTax} is null or ${t.bagTax} >= 0)`), noVacio('sale_lines', t.sku),
      noVacio('sale_lines', t.name),
      noVacio('sale_lines', t.unit),
      politicaEmpresa('sale_lines'),
    ],
  )
  .enableRLS();

/** Consumo de inventario de la venta (`components`). */
export const saleComponents = app
  .table(
    'sale_components',
    {
      id: idPk(),
      businessId: businessId(),
      saleId: ref('sale_id').notNull(),
      position: integer('position').notNull(),
      productId: ref('product_id').notNull(),
      sku: text('sku').notNull(),
      name: text('name').notNull(),
      unit: text('unit').notNull(),
      qty: dinero('qty').notNull(),
      cost: dinero('cost').notNull().default(0),
    },
    (t) => [
      uniqueIndex('sale_components_sale_position_uq').on(t.businessId, t.saleId, t.position),
      check('sale_components_importes_no_negativos', sql`(${t.qty} is null or ${t.qty} >= 0) and (${t.cost} is null or ${t.cost} >= 0)`), noVacio('sale_components', t.sku),
      noVacio('sale_components', t.name),
      noVacio('sale_components', t.unit),
      politicaEmpresa('sale_components'),
    ],
  )
  .enableRLS();

/** Lotes que consumió cada componente (`components.consumedLots`): se busca por lote. */
export const saleComponentLots = app
  .table(
    'sale_component_lots',
    {
      id: idPk(),
      businessId: businessId(),
      saleId: ref('sale_id').notNull(),
      componentId: ref('component_id').notNull(),
      position: integer('position').notNull(),
      lotId: ref('lot_id'),
      qty: dinero('qty').notNull(),
      unitCost: dinero('unit_cost').notNull().default(0),
    },
    (t) => [
      index('sale_component_lots_business_lot_idx').on(t.businessId, t.lotId),
      index('sale_component_lots_business_sale_idx').on(t.businessId, t.saleId),
      check('sale_component_lots_importes_no_negativos', sql`(${t.qty} is null or ${t.qty} >= 0) and (${t.unitCost} is null or ${t.unitCost} >= 0)`), politicaEmpresa('sale_component_lots'),
    ],
  )
  .enableRLS();

/** Faltantes de stock de una venta offline autorizada (`offlineOverride.faltantes`). */
export const saleFaltantes = app
  .table(
    'sale_faltantes',
    {
      id: idPk(),
      businessId: businessId(),
      saleId: ref('sale_id').notNull(),
      position: integer('position').notNull(),
      productId: ref('product_id'),
      qty: dinero('qty'),
      unitCost: dinero('unit_cost'),
      cost: dinero('cost'),
      status: text('status'),
      realCost: dinero('real_cost'),
      regularizadoAt: fecha('regularizado_at'),
      regularizadoPor: text('regularizado_por'),
    },
    (t) => [
      uniqueIndex('sale_faltantes_sale_position_uq').on(t.businessId, t.saleId, t.position),
      index('sale_faltantes_business_status_idx').on(t.businessId, t.status),
      politicaEmpresa('sale_faltantes'),
    ],
  )
  .enableRLS();

/** Devoluciones y rebajas (`sale_returns`). Líneas y componentes siempre se leen enteros: jsonb. */
export const saleReturns = app
  .table(
    'sale_returns',
    {
      id: idPk(),
      businessId: businessId(),
      saleId: ref('sale_id').notNull(),
      saleNumber: text('sale_number').notNull(),
      sedeId: ref('sede_id').notNull(),
      lines: jsonb('lines').$type<LineaDevolucionData[]>().notNull(),
      components: jsonb('components').$type<ComponenteDevolucionData[]>().notNull().default([]),
      kind: text('kind'),
      concepto: text('concepto'),
      reason: text('reason'),
      restock: text('restock'),
      wasteRecorded: boolean('waste_recorded').notNull().default(false),
      refundMethod: text('refund_method').notNull(),
      refundTotal: dinero('refund_total').notNull(),
      refundTax: dinero('refund_tax').notNull().default(0),
      tipRefund: dinero('tip_refund').notNull().default(0),
      note: text('note'),
      idempotencyKey: text('idempotency_key'),
      customerId: ref('customer_id'),
      estado: text('estado'),
      procesandoHasta: fecha('procesando_hasta'),
      carteraHecha: boolean('cartera_hecha'),
      stockHecho: boolean('stock_hecho'),
      cajaHecha: boolean('caja_hecha'),
      asientoHecho: boolean('asiento_hecho'),
      abonoCartera: dinero('abono_cartera').notNull().default(0),
      aSaldoFavor: dinero('a_saldo_favor').notNull().default(0),
      notaFiscal: jsonb('nota_fiscal').$type<Record<string, unknown>>(),
      userId: text('user_id').notNull(),
      userEmail: text('user_email').notNull(),
      seq: seq(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('sale_returns_business_sale_idx').on(t.businessId, t.saleId),
      index('sale_returns_business_sede_creada_idx').on(t.businessId, t.sedeId, sql`${t.createdAt} desc`),
      index('sale_returns_business_abiertas_idx')
        .on(t.businessId, t.estado, t.createdAt)
        .where(sql`${t.estado} = 'en_curso'`),
      uniqueIndex('sale_returns_devolucion_idempotente')
        .on(t.businessId, t.saleId, t.idempotencyKey)
        .where(sql`${t.idempotencyKey} is not null`),
      check('sale_returns_importes_no_negativos', sql`(${t.refundTotal} is null or ${t.refundTotal} >= 0) and (${t.refundTax} is null or ${t.refundTax} >= 0) and (${t.tipRefund} is null or ${t.tipRefund} >= 0) and (${t.abonoCartera} is null or ${t.abonoCartera} >= 0) and (${t.aSaldoFavor} is null or ${t.aSaldoFavor} >= 0)`), noVacio('sale_returns', t.saleNumber),
      noVacio('sale_returns', t.userId),
      noVacio('sale_returns', t.userEmail),
      politicaEmpresa('sale_returns'),
    ],
  )
  .enableRLS();

/** Cuentas abiertas (`orders` en Mongo). Las líneas se leen enteras: jsonb; `saleIds` es una lista de ids. */
export const salesOrders = app
  .table(
    'sales_orders',
    {
      id: idPk(),
      businessId: businessId(),
      orderNumber: text('order_number').notNull(),
      sedeId: ref('sede_id').notNull(),
      status: text('status').notNull().default('open'),
      label: text('label'),
      note: text('note'),
      lines: jsonb('lines').$type<CuentaData['lines']>().notNull().default([]),
      openedById: text('opened_by_id').notNull(),
      openedByEmail: text('opened_by_email').notNull(),
      saleId: ref('sale_id'),
      saleIds: text('sale_ids').array().notNull().default(sql`'{}'::text[]`),
      paymentSeq: integer('payment_seq').notNull().default(0),
      restaurantOrderId: ref('restaurant_order_id'),
      closedAt: fecha('closed_at'),
      seq: seq(),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('sales_orders_business_sede_numero_uq').on(t.businessId, t.sedeId, t.orderNumber),
      index('sales_orders_business_sede_estado_idx').on(t.businessId, t.sedeId, t.status, sql`${t.updatedAt} desc`),
      check('sales_orders_importes_no_negativos', sql`(${t.paymentSeq} is null or ${t.paymentSeq} >= 0)`), noVacio('sales_orders', t.orderNumber),
      noVacio('sales_orders', t.openedById),
      noVacio('sales_orders', t.openedByEmail),
      politicaEmpresa('sales_orders'),
    ],
  )
  .enableRLS();

/**
 * Contadores atómicos de ventas (`counters` en Mongo: consecutivos por sede o
 * resolución, claves de idempotencia). Misma forma que `ledger_counters`; se
 * mantienen separados porque cada módulo es dueño de su tabla.
 */
export const salesCounters = app
  .table(
    'sales_counters',
    {
      id: idPk(),
      businessId: businessId(),
      clave: text('clave').notNull(),
      // bigint: además de consecutivos, el servicio guarda aquí `Date.now()`
      // como candado de las llaves de idempotencia (`idem:<key>`); en int4 se
      // desbordaba y todo cobro con llave daba 500 (auditoría de sales).
      seq: bigint('seq', { mode: 'number' }).notNull().default(0),
    },
    (t) => [uniqueIndex('sales_counters_business_clave_uq').on(t.businessId, t.clave), politicaEmpresa('sales_counters')],
  )
  .enableRLS();

/** Rangos de consecutivos reservados por un terminal offline. */
export const offlineReservations = app
  .table(
    'offline_reservations',
    {
      id: idPk(),
      businessId: businessId(),
      sedeId: ref('sede_id').notNull(),
      cajaSessionId: ref('caja_session_id').notNull(),
      userId: text('user_id').notNull(),
      userEmail: text('user_email').notNull(),
      deviceId: text('device_id').notNull(),
      prefix: text('prefix').notNull(),
      from: integer('from').notNull(),
      to: integer('to').notNull(),
      seq: seq(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('offline_reservations_business_sede_creada_idx').on(t.businessId, t.sedeId, sql`${t.createdAt} desc`),
      index('offline_reservations_business_caja_idx').on(t.businessId, t.cajaSessionId),
      check('offline_reservations_rango', sql`${t.from} >= 1 and ${t.to} >= 1`), noVacio('offline_reservations', t.userId),
      noVacio('offline_reservations', t.userEmail),
      noVacio('offline_reservations', t.deviceId),
      noVacio('offline_reservations', t.prefix),
      politicaEmpresa('offline_reservations'),
    ],
  )
  .enableRLS();

/**
 * Candados de las ventas offline. El `id` es el UUID del terminal (PK) y
 * (sede, número) es único: así no se vende dos veces el mismo consecutivo.
 */
export const offlineSaleClaims = app
  .table(
    'offline_sale_claims',
    {
      /**
       * UUID del terminal: único POR EMPRESA (llave compuesta), como en Mongo, donde
       * cada empresa tenía su base. Una PK global dejaba que el UUID de otra
       * empresa bloqueara este para siempre (auditoría de sales).
       */
      id: text('id').notNull(),
      businessId: businessId(),
      sedeId: ref('sede_id').notNull(),
      saleNumber: text('sale_number').notNull(),
      reservationId: ref('reservation_id').notNull(),
      userId: text('user_id').notNull(),
      status: text('status').notNull().default('processing'),
      saleId: ref('sale_id'),
      seq: seq(),
      ...marcasDeTiempo(),
    },
    (t) => [
      primaryKey({ name: 'offline_sale_claims_pk', columns: [t.businessId, t.id] }),
      uniqueIndex('offline_sale_claims_sede_numero_uq').on(t.businessId, t.sedeId, t.saleNumber),
      index('offline_sale_claims_business_reserva_idx').on(t.businessId, t.reservationId, t.status),
      noVacio('offline_sale_claims', t.saleNumber),
      noVacio('offline_sale_claims', t.userId),
      politicaEmpresa('offline_sale_claims'),
    ],
  )
  .enableRLS();

/** Bandeja de conflictos offline. El `id` es el UUID de la venta (`offlineId`). */
export const offlineConflicts = app
  .table(
    'offline_conflicts',
    {
      /**
       * UUID del terminal: único POR EMPRESA (llave compuesta), como en Mongo, donde
       * cada empresa tenía su base. Una PK global dejaba que el UUID de otra
       * empresa bloqueara este para siempre (auditoría de sales).
       */
      id: text('id').notNull(),
      businessId: businessId(),
      sedeId: ref('sede_id').notNull(),
      saleNumber: text('sale_number').notNull(),
      reason: text('reason').notNull(),
      message: text('message').notNull(),
      userId: text('user_id').notNull(),
      userEmail: text('user_email'),
      soldAt: fecha('sold_at'),
      expectedGrandTotal: dinero('expected_grand_total'),
      payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
      status: text('status').notNull().default('abierto'),
      saleId: ref('sale_id'),
      resolvedById: text('resolved_by_id'),
      resolvedAt: fecha('resolved_at'),
      seq: seq(),
      ...marcasDeTiempo(),
    },
    (t) => [
      // Destino del upsert de `guardarAbierto` (la empresa va primero).
      primaryKey({ name: 'offline_conflicts_pk', columns: [t.businessId, t.id] }),
      index('offline_conflicts_business_sede_estado_idx').on(t.businessId, t.sedeId, t.status, sql`${t.updatedAt} desc`),
      check('offline_conflicts_importes_no_negativos', sql`(${t.expectedGrandTotal} is null or ${t.expectedGrandTotal} >= 0)`), politicaEmpresa('offline_conflicts'),
    ],
  )
  .enableRLS();

/** Liquidaciones de plataforma (`platform_settlements`). `saleIds` se lee entera. */
export const platformSettlements = app
  .table(
    'platform_settlements',
    {
      id: idPk(),
      businessId: businessId(),
      platform: text('platform').notNull(),
      sedeId: ref('sede_id').notNull(),
      saleIds: text('sale_ids').array().notNull().default(sql`'{}'::text[]`),
      gross: dinero('gross').notNull(),
      received: dinero('received').notNull(),
      commission: dinero('commission').notNull(),
      commissionIva: dinero('commission_iva').notNull().default(0),
      retefuente: dinero('retefuente').notNull().default(0),
      reteIca: dinero('rete_ica').notNull().default(0),
      reteIva: dinero('rete_iva').notNull().default(0),
      ajustePrecio: dinero('ajuste_precio').notNull().default(0),
      ivaDescontable: boolean('iva_descontable').notNull().default(false),
      date: text('date').notNull(),
      note: text('note'),
      status: text('status').notNull().default('active'),
      createdByEmail: text('created_by_email'),
      voidedByEmail: text('voided_by_email'),
      voidedAt: fecha('voided_at'),
      seq: seq(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('platform_settlements_business_sede_plataforma_fecha_idx').on(
        t.businessId,
        t.sedeId,
        t.platform,
        sql`${t.date} desc`,
      ),
      check('platform_settlements_importes_no_negativos', sql`(${t.gross} is null or ${t.gross} >= 0) and (${t.received} is null or ${t.received} >= 0) and (${t.commission} is null or ${t.commission} >= 0) and (${t.commissionIva} is null or ${t.commissionIva} >= 0) and (${t.retefuente} is null or ${t.retefuente} >= 0) and (${t.reteIca} is null or ${t.reteIca} >= 0) and (${t.reteIva} is null or ${t.reteIva} >= 0)`), noVacio('platform_settlements', t.date),
      politicaEmpresa('platform_settlements'),
    ],
  )
  .enableRLS();

/**
 * Saldo a favor por cliente. `aplicados` son las marcas de idempotencia (ids de
 * movimientos ya aplicados): un `text[]` para que el saldo y la marca cambien en
 * la MISMA sentencia (`saldo = saldo + x, aplicados = array_append(...)`), como
 * el `$inc` + `$addToSet` de Mongo. Sin marcas es `null` (Mongo no lo guarda).
 */
export const saldoFavorClientes = app
  .table(
    'saldo_favor_clientes',
    {
      id: idPk(),
      businessId: businessId(),
      customerId: ref('customer_id').notNull(),
      saldo: dinero('saldo').notNull().default(0),
      customerName: text('customer_name'),
      aplicados: text('aplicados').array(),
      seq: seq(),
      ...marcasDeTiempo(),
    },
    // Sin check(saldo >= 0) a propósito: `deshacer` resta sin condición, como el
    // `$inc` de Mongo (que no valida `min`). Si el cliente ya gastó el saldo de un
    // abono que se suelta, el saldo queda negativo —refleja lo que debe— en vez
    // de fallar y dejar el movimiento sin retirar (auditoría de sales).
    (t) => [uniqueIndex('saldo_favor_cliente').on(t.businessId, t.customerId), politicaEmpresa('saldo_favor_clientes')],
  )
  .enableRLS();

/** Auxiliar del saldo a favor. (origen, tipo) es único: la reserva es idempotente. */
export const saldoFavorMovimientos = app
  .table(
    'saldo_favor_movimientos',
    {
      id: idPk(),
      businessId: businessId(),
      customerId: ref('customer_id'),
      tipo: text('tipo').notNull(),
      amount: dinero('amount').notNull(),
      sourceType: text('source_type').notNull(),
      sourceId: text('source_id').notNull(),
      sedeId: ref('sede_id'),
      fecha: text('fecha').notNull(),
      memo: text('memo'),
      aplicado: boolean('aplicado').notNull().default(false),
      seq: seq(),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('saldo_favor_movimiento_origen').on(t.businessId, t.sourceType, t.sourceId, t.tipo),
      index('saldo_favor_movimientos_business_cliente_creado_idx').on(t.businessId, t.customerId, sql`${t.createdAt} desc`),
      index('saldo_favor_sin_aplicar')
        .on(t.businessId, t.aplicado, t.createdAt)
        .where(sql`${t.aplicado} = false`),
      check('saldo_favor_movimientos_importes_no_negativos', sql`(${t.amount} is null or ${t.amount} >= 0)`), noVacio('saldo_favor_movimientos', t.sourceType),
      noVacio('saldo_favor_movimientos', t.sourceId),
      noVacio('saldo_favor_movimientos', t.fecha),
      politicaEmpresa('saldo_favor_movimientos'),
    ],
  )
  .enableRLS();

/** Descuentos sin referencia (`notas_sin_referencia`). */
export const notasSinReferencia = app
  .table(
    'notas_sin_referencia',
    {
      id: idPk(),
      businessId: businessId(),
      sedeId: ref('sede_id').notNull(),
      customerId: ref('customer_id').notNull(),
      customerName: text('customer_name'),
      docNumber: text('doc_number').notNull(),
      concepto: text('concepto').notNull(),
      desde: text('desde').notNull(),
      hasta: text('hasta').notNull(),
      amount: dinero('amount').notNull(),
      iva: dinero('iva').notNull().default(0),
      inc: dinero('inc').notNull().default(0),
      refundMethod: text('refund_method').notNull(),
      reason: text('reason').notNull(),
      idempotencyKey: text('idempotency_key').notNull(),
      estado: text('estado').notNull().default('en_curso'),
      procesandoHasta: fecha('procesando_hasta'),
      cajaHecha: boolean('caja_hecha').notNull().default(false),
      asientoHecho: boolean('asiento_hecho').notNull().default(false),
      abonoCartera: dinero('abono_cartera').notNull().default(0),
      carteraHecha: boolean('cartera_hecha').notNull().default(false),
      notaFiscal: jsonb('nota_fiscal').$type<Record<string, unknown>>(),
      userId: text('user_id').notNull(),
      userEmail: text('user_email').notNull(),
      seq: seq(),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('nota_sin_referencia_idempotente').on(t.businessId, t.idempotencyKey),
      index('notas_sin_referencia_business_sede_creada_idx').on(t.businessId, t.sedeId, sql`${t.createdAt} desc`),
      index('notas_sin_referencia_business_abiertas_idx')
        .on(t.businessId, t.estado, t.createdAt)
        .where(sql`${t.estado} = 'en_curso'`),
      check('notas_sin_referencia_importes_no_negativos', sql`(${t.amount} is null or ${t.amount} >= 0) and (${t.iva} is null or ${t.iva} >= 0) and (${t.inc} is null or ${t.inc} >= 0) and (${t.abonoCartera} is null or ${t.abonoCartera} >= 0)`), noVacio('notas_sin_referencia', t.docNumber),
      noVacio('notas_sin_referencia', t.desde),
      noVacio('notas_sin_referencia', t.hasta),
      noVacio('notas_sin_referencia', t.reason),
      noVacio('notas_sin_referencia', t.idempotencyKey),
      noVacio('notas_sin_referencia', t.userId),
      noVacio('notas_sin_referencia', t.userEmail),
      politicaEmpresa('notas_sin_referencia'),
    ],
  )
  .enableRLS();

/** Ventas a las que se asignó una nota sin referencia (`asignaciones`): se busca por venta. */
export const notasSinReferenciaAsignaciones = app
  .table(
    'notas_sin_referencia_asignaciones',
    {
      id: idPk(),
      businessId: businessId(),
      notaId: ref('nota_id').notNull(),
      position: integer('position').notNull(),
      saleId: ref('sale_id').notNull(),
      productId: text('product_id').notNull(),
      amount: dinero('amount').notNull(),
      tax: dinero('tax').notNull(),
    },
    (t) => [
      uniqueIndex('notas_sin_referencia_asignaciones_nota_position_uq').on(t.businessId, t.notaId, t.position),
      index('notas_sin_referencia_asignaciones_business_venta_idx').on(t.businessId, t.saleId),
      politicaEmpresa('notas_sin_referencia_asignaciones'),
    ],
  )
  .enableRLS();
