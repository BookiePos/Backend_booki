import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, text } from 'drizzle-orm/pg-core';
import { app, businessId, dinero, idPk, marcasDeTiempo, politicaEmpresa, ref, noVacio } from '../../../../shared/db/base';
import type { DiscountKind } from '../../domain/discount.constants';

/**
 * Tabla de empresa de descuentos por sede (`biz_<id>.discounts` en Mongo). Las
 * propiedades TS llevan el nombre exacto del campo Mongo. `seq` (identity) es el
 * desempate estable del listado (activos primero, luego nombre).
 */
export const discounts = app
  .table(
    'discounts',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      sedeId: ref('sede_id').notNull(),
      name: text('name').notNull(),
      type: text('type').$type<DiscountKind>().notNull(),
      value: dinero('value').notNull(),
      active: boolean('active').notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      noVacio('discounts', t.name),
      index('discounts_business_sede_idx').on(t.businessId, t.sedeId),
      check('discounts_value_check', sql`${t.value} >= 0`),
      politicaEmpresa('discounts'),
    ],
  )
  .enableRLS();
