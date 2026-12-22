import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, text } from 'drizzle-orm/pg-core';
import { app, businessId, dinero, idPk, marcasDeTiempo, politicaEmpresa, ref, noVacio } from '../../../../shared/db/base';

/**
 * Tabla de empresa de zonas de domicilio (`biz_<id>.delivery_zones` en Mongo). Las
 * propiedades TS llevan el nombre exacto del campo Mongo. `seq` (identity) es el
 * desempate estable del listado (tarifa, nombre).
 *
 * El seguimiento de entregas NO tiene tabla propia: vive en el bloque `delivery`
 * (jsonb) de `app.sales` (ver `sales.schema.ts`).
 */
export const deliveryZones = app
  .table(
    'delivery_zones',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      sedeId: ref('sede_id').notNull(),
      name: text('name').notNull(),
      fee: dinero('fee').notNull().default(0),
      active: boolean('active').notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      noVacio('delivery_zones', t.name),
      index('delivery_zones_business_sede_name_idx').on(t.businessId, t.sedeId, t.name),
      check('delivery_zones_fee_check', sql`${t.fee} >= 0`),
      politicaEmpresa('delivery_zones'),
    ],
  )
  .enableRLS();
