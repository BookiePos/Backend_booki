import { sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

/**
 * Piezas comunes de los repositorios Postgres de los módulos comerciales
 * (catálogo, clientes, proveedores, descuentos, domicilios).
 */

/**
 * Fila → objeto plano de dominio: sin `businessId` ni `seq`, y sin los campos
 * nulos (en Mongo un campo sin valor no existe), salvo los de `conservarNulos`
 * (los `default: null` de Mongoose). Un texto vacío `''` SÍ sale: no es ausencia.
 * Agrega `_id` como alias de `id`.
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
 * recortados como el `trim: true` de Mongoose.
 */
export function limpiar<T extends object>(valores: T): Partial<T> {
  const salida: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(valores)) {
    if (v === undefined) continue;
    salida[k] = typeof v === 'string' ? v.trim() : v;
  }
  return salida as Partial<T>;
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

/** Escapa `\`, `%` y `_` para usar el texto como literal dentro de un `like … escape '\'`. */
export const escaparLike = (texto: string): string => texto.replace(/[\\%_]/g, '\\$&');

/** Ejecuta una escritura y traduce el 23505 al error de dominio (el E11000 de Mongo). */
export async function conDuplicado<T>(escribir: () => Promise<T>, error: () => Error): Promise<T> {
  try {
    return await escribir();
  } catch (err) {
    if (esDuplicado(err)) throw error();
    throw err;
  }
}
