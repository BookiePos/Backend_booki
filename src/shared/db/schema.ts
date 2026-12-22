import { index, text } from 'drizzle-orm/pg-core';
import { app, businessId, idPk, politicaEmpresa } from './base';

/**
 * Esquema Drizzle de la base Postgres (Supabase): reúne las tablas de todos los
 * módulos. drizzle-kit (`drizzle.config.ts`) y el `PostgresModule` leen este
 * archivo.
 *
 * Cada módulo define sus tablas en
 * `modules/<m>/infrastructure/postgres/<m>.schema.ts` (importando las piezas
 * de `./base`) y se agrega abajo con una línea `export *`. Las reglas:
 *   * tablas en el schema `app` (nunca `public`);
 *   * tabla de empresa: `businessId()` con índice, `politicaEmpresa(...)` y
 *     `.enableRLS()`; la migración agrega `FORCE ROW LEVEL SECURITY`;
 *   * IDs: los 24 hex de Mongo como `text` (`idPk()`), nuevos con `nuevoId()`.
 *
 * Tenencia (decisión 1 del plan): tablas compartidas con `business_id` y RLS;
 * la app consulta como `booki_app` (sin BYPASSRLS) dentro de `withTenant`
 * (ver `tenancy.ts`).
 */
export { app, ROL_APP } from './base';

/** Tabla piloto de la fase 1: solo sirve para probar RLS y el puente de tenencia. */
export const tenancyProbe = app
  .table(
    'tenancy_probe',
    {
      id: idPk(),
      businessId: businessId(),
      nombre: text('nombre'),
    },
    (t) => [index('tenancy_probe_business_id_idx').on(t.businessId), politicaEmpresa('tenancy_probe')],
  )
  .enableRLS();

// ── Tablas de los módulos (fase 3). Una línea por módulo, en orden alfabético. ──
export * from '../../modules/attendance/infrastructure/postgres/attendance.schema';
export * from '../../modules/billing/infrastructure/postgres/billing.schema';
export * from '../../modules/caja/infrastructure/postgres/caja.schema';
export * from '../../modules/catalog/infrastructure/postgres/catalog.schema';
export * from '../../modules/control/infrastructure/postgres/control.schema';
export * from '../../modules/core-audit/infrastructure/postgres/core-audit.schema';
export * from '../../modules/core-auth/infrastructure/postgres/core-auth.schema';
export * from '../../modules/core-ledger/infrastructure/postgres/core-ledger.schema';
export * from '../../modules/core-params/infrastructure/postgres/core-params.schema';
export * from '../../modules/core-tax/infrastructure/postgres/core-tax.schema';
export * from '../../modules/customers/infrastructure/postgres/customers.schema';
export * from '../../modules/delivery/infrastructure/postgres/delivery.schema';
export * from '../../modules/discounts/infrastructure/postgres/discounts.schema';
export * from '../../modules/einvoicing/infrastructure/postgres/einvoicing.schema';
export * from '../../modules/employees/infrastructure/postgres/employees.schema';
export * from '../../modules/finance/infrastructure/postgres/finance.schema';
export * from '../../modules/inventory/infrastructure/postgres/inventory.schema';
export * from '../../modules/invoice-scan/infrastructure/postgres/invoice-scan.schema';
export * from '../../modules/payroll/infrastructure/postgres/payroll.schema';
export * from '../../modules/production/infrastructure/postgres/production.schema';
export * from '../../modules/purchasing/infrastructure/postgres/purchasing.schema';
export * from '../../modules/restaurant/infrastructure/postgres/restaurant.schema';
export * from '../../modules/sales/infrastructure/postgres/sales.schema';
export * from '../../modules/sedes/infrastructure/postgres/sedes.schema';
export * from '../../modules/suppliers/infrastructure/postgres/suppliers.schema';
