import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { app, businessId, dinero, idPk, marcasDeTiempo, politicaEmpresa, ref, noVacio } from '../../../../shared/db/base';
import type { CustomerDocType } from '../../domain/customer.constants';

/**
 * Tablas de empresa de clientes (`biz_<id>.customers` en Mongo). Las propiedades
 * TS llevan el nombre exacto del campo Mongo. `seq` (identity) es el desempate
 * estable del listado por nombre.
 */

/**
 * `customers`. `responsabilidadesFiscales` va en `jsonb`: es una lista de códigos
 * DIAN que siempre se lee y se escribe entera con el cliente, nunca se filtra ni
 * se suma por dentro (y Mongoose siempre la entregaba, vacía si no había).
 */
export const customers = app
  .table(
    'customers',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      name: text('name').notNull(),
      docType: text('doc_type').$type<CustomerDocType>().notNull().default('CC'),
      docNumber: text('doc_number').notNull(),
      phone: text('phone'),
      email: text('email'),
      address: text('address'),
      city: text('city'),
      dianDocType: text('dian_doc_type'),
      nitDv: text('nit_dv'),
      tipoPersona: text('tipo_persona'),
      responsabilidadesFiscales: jsonb('responsabilidades_fiscales').$type<string[]>().notNull().default([]),
      regimen: text('regimen'),
      municipioDane: text('municipio_dane'),
      emailFacturacion: text('email_facturacion'),
      creditLimit: dinero('credit_limit').notNull().default(0),
      priceListId: ref('price_list_id'),
      notes: text('notes'),
      active: boolean('active').notNull().default(true),
      createdByEmail: text('created_by_email'),
      ...marcasDeTiempo(),
    },
    (t) => [
      noVacio('customers', t.name),
      noVacio('customers', t.docNumber),
      uniqueIndex('customers_business_doc_uq').on(t.businessId, t.docType, t.docNumber),
      index('customers_business_name_idx').on(t.businessId, t.name),
      check('customers_credit_limit_check', sql`${t.creditLimit} >= 0`),
      politicaEmpresa('customers'),
    ],
  )
  .enableRLS();
