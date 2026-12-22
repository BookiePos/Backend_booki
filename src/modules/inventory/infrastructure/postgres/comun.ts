import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { FiltroSede } from '../../domain/existencias';

/** Un id de Mongo ya viene como cadena; las filas devuelven `{ ...fila, id, _id }`. */
export function conAlias<T extends { id: string }>(fila: T): T & { _id: string } {
  return { ...fila, _id: fila.id };
}

/**
 * Fila → objeto plano de dominio: sin `businessId`, y sin los campos nulos (en
 * Mongo un campo sin valor no existe). Las referencias ya son cadena.
 */
export function aPlanoPg<T>(fila: Record<string, unknown>): T {
  const plano: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fila)) {
    // `seq` es el orden de inserción interno de Postgres: no existía en Mongo y no sale.
    if (k === 'businessId' || k === 'seq' || v === null || v === undefined) continue;
    plano[k] = v;
  }
  return conAlias(plano as { id: string }) as unknown as T;
}

/**
 * Filtro por sede: una sede concreta, o las sedes permitidas del usuario, o
 * nada si no hay restricción (como `sedeMatch` de Mongo). Una lista vacía no
 * deja pasar nada, como el `$in: []` de Mongo.
 */
export function condicionSede(columna: PgColumn, filtro: FiltroSede): SQL | undefined {
  if (filtro.sedeId) return eq(columna, filtro.sedeId);
  if (filtro.restringirA) {
    return filtro.restringirA.length === 0 ? sql`false` : inArray(columna, filtro.restringirA);
  }
  return undefined;
}

export const todas = (...condiciones: (SQL | undefined)[]): SQL | undefined => and(...condiciones);

/** Orden binario (el de Mongo), no el de la intercalación de la base. */
export const binario = (columna: PgColumn): SQL => sql`${columna} collate "C"`;

export const recortar = (v: unknown): unknown => (typeof v === 'string' ? v.trim() : v);
