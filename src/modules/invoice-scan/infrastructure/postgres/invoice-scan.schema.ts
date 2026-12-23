import { sql } from 'drizzle-orm';
import { bigint, index, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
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
import type {
  AplicadoData,
  DecisionLineaData,
  HistorialData,
  PaginaData,
} from '../../domain/factura-escaneada';
import type { InvoiceScanStatus } from '../../domain/invoice-scan.constants';

/**
 * Esquema Postgres de facturas escaneadas.
 *
 * Todo lo que la factura lleva por dentro (`pages`, `lineDecisions`, `appliedTo`,
 * `history`, `draft`) se lee y se escribe entero junto a su fila y ningún
 * repositorio filtra ni suma por ahí, así que van en `jsonb` (no hay tablas
 * hijas). La fusión de productos reescribe `lineDecisions[].productId` con SQL
 * sobre el `jsonb`.
 */

/** Desempate por orden de inserción (`created_at` empata dentro de una transacción). */
const seq = () => bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity();

/** Factura de compra escaneada. Mongo: `invoice_scans`. */
export const invoiceScans = app
  .table(
    'invoice_scans',
    {
      id: idPk(),
      businessId: businessId(),
      seq: seq(),
      pages: jsonb('pages').$type<PaginaData[]>().notNull().default(sql`'[]'::jsonb`),
      status: text('status').$type<InvoiceScanStatus>().notNull().default('uploaded'),
      /** Contador de lecturas con IA (lo mueve `$inc`). */
      extractions: bigint('extractions', { mode: 'number' }).default(0),
      draft: jsonb('draft').$type<unknown>(),
      supplierDocNumber: text('supplier_doc_number'),
      invoiceNumber: text('invoice_number'),
      supplierId: ref('supplier_id'),
      supplierMatch: text('supplier_match').notNull().default('unknown'),
      sedeId: ref('sede_id'),
      /** `null` = campo ausente (facturas viejas): siguen visibles como antes. */
      uploaderSedeIds: text('uploader_sede_ids').array(),
      lineDecisions: jsonb('line_decisions').$type<DecisionLineaData[]>().notNull().default(sql`'[]'::jsonb`),
      appliedTo: jsonb('applied_to').$type<Partial<AplicadoData>>().notNull().default(sql`'{}'::jsonb`),
      history: jsonb('history').$type<HistorialData[]>().notNull().default(sql`'[]'::jsonb`),
      error: text('error'),
      createdByEmail: text('created_by_email').notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      // `status` y `createdByEmail` se escriben por `create`/`save()`: Mongoose rechaza `''`.
      noVacio('invoice_scans', t.status),
      noVacio('invoice_scans', t.createdByEmail),
      index('invoice_scans_business_doc_idx').on(t.businessId, t.supplierDocNumber, t.invoiceNumber),
      index('invoice_scans_business_created_idx').on(t.businessId, t.createdAt, t.seq),
      // La misma factura no se aplica dos veces (`uniq_applied_invoice` de Mongo): índice único PARCIAL.
      uniqueIndex('invoice_scans_applied_uq')
        .on(t.businessId, t.supplierDocNumber, t.invoiceNumber)
        .where(sql`${t.status} = 'applied' and ${t.supplierDocNumber} is not null and ${t.invoiceNumber} is not null`),
      politicaEmpresa('invoice_scans'),
    ],
  )
  .enableRLS();

/** Cómo llama un proveedor a un producto nuestro. Mongo: `supplier_item_aliases`. */
export const supplierItemAliases = app
  .table(
    'supplier_item_aliases',
    {
      id: idPk(),
      businessId: businessId(),
      seq: seq(),
      supplierId: ref('supplier_id').notNull(),
      /** Descripción del proveedor ya normalizada. */
      rawText: text('raw_text').notNull(),
      productId: ref('product_id').notNull(),
      textoOriginal: text('texto_original'),
      contenido: dinero('contenido'),
      /** Veces usado (lo mueve `$inc`). */
      hits: bigint('hits', { mode: 'number' }).notNull().default(1),
      lastUsedAt: fecha('last_used_at'),
      ...marcasDeTiempo(),
    },
    (t) => [
      // (proveedor, texto) es único dentro de la empresa. Sin `noVacio`: `registrar` escribe
      // por `updateOne` con upsert (sin validadores), donde Mongo acepta `''`.
      uniqueIndex('supplier_item_aliases_business_supplier_text_uq').on(t.businessId, t.supplierId, t.rawText),
      index('supplier_item_aliases_business_product_idx').on(t.businessId, t.productId),
      politicaEmpresa('supplier_item_aliases'),
    ],
  )
  .enableRLS();
