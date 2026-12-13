import { sql } from 'drizzle-orm';
import { index, pgPolicy, pgSchema, text } from 'drizzle-orm/pg-core';

/**
 * Esquema Drizzle de la base Postgres (Supabase).
 *
 * Todas las tablas de la app viven en el schema `app`, NO en `public`: la Data
 * API de Supabase (PostgREST) expone `public` a los roles `anon` y
 * `authenticated`, y estas tablas solo las debe tocar el backend. La migración
 * además revoca todo sobre `app` a esos dos roles.
 *
 * Tenencia (decisión 1 del plan): tablas compartidas con `business_id` y RLS.
 * Cada tabla de empresa lleva la política `business_id = app.current_business_id()`
 * y RLS forzada; la app consulta como el rol `booki_app` (sin BYPASSRLS) dentro de
 * `withTenant` (ver `tenancy.ts`).
 *
 * IDs (decisión 3): los mismos 24 hex de Mongo, como `text`.
 *
 * Fase 1: solo existe la tabla piloto `tenancy_probe`, para probar el
 * aislamiento. Las tablas reales (los 73 esquemas de Mongoose) llegan en la
 * fase 3.
 */
export const app = pgSchema('app');

/** Rol con el que la app consulta dentro de una transacción de empresa. */
export const ROL_APP = 'booki_app';

/**
 * Condición de aislamiento común a todas las tablas de empresa. El `(select ...)`
 * hace que Postgres evalúe la función una vez por consulta (initplan), no fila a fila.
 */
const deLaEmpresaActual = sql`business_id = (select app.current_business_id())`;

/** Tabla piloto de la fase 1: solo sirve para probar RLS y el puente de tenencia. */
export const tenancyProbe = app
  .table(
    'tenancy_probe',
    {
      id: text('id').primaryKey(),
      businessId: text('business_id').notNull(),
      nombre: text('nombre'),
    },
    (t) => [
      index('tenancy_probe_business_id_idx').on(t.businessId),
      pgPolicy('tenancy_probe_aislamiento', {
        as: 'permissive',
        for: 'all',
        using: deLaEmpresaActual,
        withCheck: deLaEmpresaActual,
      }),
    ],
  )
  .enableRLS();
