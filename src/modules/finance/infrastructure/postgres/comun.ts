import { inArray, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { RegistroDuplicadoError } from '../../domain/finanzas';

/**
 * Fila → objeto plano de dominio: sin `businessId` ni `seq`, y sin los campos
 * nulos (en Mongo un campo sin valor no existe), salvo los que en Mongo tienen
 * `default: null` y por eso salen como `null` (`conservarNulos`). Agrega `_id`.
 */
export function aPlanoPg<T>(fila: Record<string, unknown>, conservarNulos: readonly string[] = []): T {
  const plano: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fila)) {
    if (k === 'businessId' || k === 'seq') continue;
    if (v === undefined || (v === null && !conservarNulos.includes(k))) continue;
    plano[k] = v;
  }
  return { ...plano, _id: plano.id } as unknown as T;
}

/**
 * Valores a escribir: sin los `undefined` (= no tocar) y con los textos
 * recortados como el `trim: true` de Mongoose. `noRecortar` son los campos que
 * en Mongo no llevaban `trim`.
 */
export function limpiar<T extends object>(valores: T, noRecortar: readonly string[] = []): Partial<T> {
  const salida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(valores)) {
    if (v === undefined) continue;
    salida[k] = typeof v === 'string' && !noRecortar.includes(k) ? v.trim() : v;
  }
  return salida as Partial<T>;
}

/** `sede_id in (…)`; `null`/ausente = sin filtro; lista vacía = nada (el `$in: []` de Mongo). */
export function condicionSedes(columna: PgColumn, sedeIds: readonly string[] | null | undefined): SQL | undefined {
  if (!sedeIds) return undefined;
  return sedeIds.length === 0 ? sql`false` : inArray(columna, [...sedeIds]);
}

/** Las sedes dadas más las consolidadas (sin sede): `sedeId in (…) or sedeId is null`. */
export function condicionSedesOConsolidadas(
  columna: PgColumn,
  sedeIds: readonly string[] | null | undefined,
): SQL | undefined {
  if (!sedeIds) return undefined;
  return sedeIds.length === 0 ? sql`${columna} is null` : sql`(${inArray(columna, [...sedeIds])} or ${columna} is null)`;
}

/** Orden binario (el de Mongo), no el de la intercalación de la base. */
export const binario = (columna: PgColumn): SQL => sql`${columna} collate "C"`;

/** ¿El error es un duplicado por índice único (23505)? Drizzle envuelve el del driver: se mira `cause`. */
export function esDuplicado(err: unknown): boolean {
  let actual: unknown = err;
  for (let i = 0; i < 3 && actual && typeof actual === 'object'; i++) {
    if ((actual as { code?: unknown }).code === '23505') return true;
    actual = (actual as { cause?: unknown }).cause;
  }
  return false;
}

/** Ejecuta una escritura y traduce el 23505 al error de dominio (el E11000 de Mongo). */
export async function conDuplicado<T>(escribir: () => Promise<T>, mensaje?: string): Promise<T> {
  try {
    return await escribir();
  } catch (err) {
    if (esDuplicado(err)) throw new RegistroDuplicadoError(mensaje);
    throw err;
  }
}
