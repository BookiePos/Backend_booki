import { sql, type ExtractTablesWithRelations } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT, PgTransaction } from 'drizzle-orm/pg-core';
import { TenantContext } from '../tenancy/tenant-context';
import { ROL_APP } from './base';

/**
 * Puente entre el `TenantContext` (AsyncLocalStorage) y RLS de Postgres.
 *
 * Toda consulta a tablas de empresa va dentro de `withTenant`/`tenantTx`, que
 * abre una transacción y, antes de correr `fn`:
 *   1. `set_config('app.business_id', <empresa>, true)` — local a la
 *      transacción, así sirve con el pooler en modo transacción (la conexión
 *      vuelve al pool limpia);
 *   2. `set local role booki_app` — el rol sin BYPASSRLS: RLS aplica aunque la
 *      conexión sea la del dueño de las tablas.
 *
 * Falla cerrado: sin empresa (ni explícita ni en contexto) lanza ANTES de tocar
 * la base. Nunca hay consulta sin filtro.
 *
 * RLS es la segunda barrera: los repositorios de la fase 3 igual filtran por
 * `business_id` en cada consulta.
 */
export type TxDeEmpresa<H extends PgQueryResultHKT, S extends Record<string, unknown>> = PgTransaction<
  H,
  S,
  ExtractTablesWithRelations<S>
>;

/** Empresa a usar: la explícita o la del contexto. Lanza si no hay ninguna. */
export function empresaParaConsulta(businessId?: string): string {
  const id = (businessId ?? TenantContext.current()?.businessId)?.trim();
  if (!id) {
    throw new Error('No hay empresa (tenant) para esta consulta a Postgres: se niega a consultar sin filtro.');
  }
  return id;
}

/** Corre `fn` en una transacción atada a `businessId` (o a la empresa del contexto). */
export async function withTenant<H extends PgQueryResultHKT, S extends Record<string, unknown>, T>(
  db: PgDatabase<H, S>,
  businessId: string | undefined,
  fn: (tx: TxDeEmpresa<H, S>) => Promise<T>,
): Promise<T> {
  const empresa = empresaParaConsulta(businessId);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.business_id', ${empresa}, true)`);
    await tx.execute(sql.raw(`set local role ${ROL_APP}`));
    return fn(tx);
  });
}

/** `withTenant` con la empresa del `TenantContext` activo. */
export function tenantTx<H extends PgQueryResultHKT, S extends Record<string, unknown>, T>(
  db: PgDatabase<H, S>,
  fn: (tx: TxDeEmpresa<H, S>) => Promise<T>,
): Promise<T> {
  return withTenant(db, undefined, fn);
}

/**
 * Transacción del plano de control (empresas, usuarios, membresías…): tablas
 * sin empresa. Corre como `booki_app` y SIN `app.business_id`, así que una
 * tabla de empresa no devuelve nada aquí (falla cerrado) y solo responden las
 * tablas con `politicaControl`.
 */
export async function withControl<H extends PgQueryResultHKT, S extends Record<string, unknown>, T>(
  db: PgDatabase<H, S>,
  fn: (tx: TxDeEmpresa<H, S>) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql.raw(`set local role ${ROL_APP}`));
    return fn(tx);
  });
}
