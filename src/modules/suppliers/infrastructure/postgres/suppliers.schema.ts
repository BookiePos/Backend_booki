import { bigint, boolean, index, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { app, businessId, idPk, marcasDeTiempo, politicaEmpresa, noVacio } from '../../../../shared/db/base';
import type { SupplierDocType } from '../../domain/supplier.constants';

/**
 * Tabla de empresa de proveedores (`biz_<id>.suppliers` en Mongo). Las propiedades
 * TS llevan el nombre exacto del campo Mongo. `seq` (identity) es el desempate
 * estable de los listados.
 */
export const suppliers = app
  .table(
    'suppliers',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      name: text('name').notNull(),
      docType: text('doc_type').$type<SupplierDocType>().notNull().default('NIT'),
      docNumber: text('doc_number').notNull(),
      phone: text('phone'),
      email: text('email'),
      contactName: text('contact_name'),
      address: text('address'),
      city: text('city'),
      category: text('category'),
      notes: text('notes'),
      active: boolean('active').notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      noVacio('suppliers', t.name),
      noVacio('suppliers', t.docNumber),
      uniqueIndex('suppliers_business_doc_uq').on(t.businessId, t.docType, t.docNumber),
      index('suppliers_business_name_idx').on(t.businessId, t.name),
      politicaEmpresa('suppliers'),
    ],
  )
  .enableRLS();
