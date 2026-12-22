import { sql, type SQL } from 'drizzle-orm';

/**
 * Nombre del índice único violado (23505), o `null` si el error no es un
 * duplicado. Drizzle envuelve el error del driver: se busca en `cause`. postgres.js
 * lo llama `constraint_name`, PGlite `constraint`; si no viene, se saca del mensaje.
 */
export function indiceDuplicado(err: unknown): string | null {
  let actual: unknown = err;
  for (let i = 0; i < 4 && actual && typeof actual === 'object'; i++) {
    const e = actual as { code?: unknown; constraint_name?: unknown; constraint?: unknown; message?: unknown };
    if (e.code === '23505') {
      const nombre = e.constraint_name ?? e.constraint;
      if (typeof nombre === 'string' && nombre) return nombre;
      return /constraint "([^"]+)"/.exec(String(e.message ?? ''))?.[1] ?? '';
    }
    actual = (actual as { cause?: unknown }).cause;
  }
  return null;
}

/**
 * Fila → objeto plano de dominio, el mismo que armaba `aPlano` en Mongo: sin
 * `businessId`, `id` y `_id` como cadena, y sin los campos nulos (en Mongo un
 * campo sin valor no existe). `conservarNulos` son los campos cuyo `null` es un
 * valor real en Mongo (default `null` en el esquema, p. ej. `procesandoHasta`).
 */
export function aPlanoPg<T>(fila: object, conservarNulos: readonly string[] = []): T {
  const plano: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fila)) {
    if (k === 'businessId' || k === 'seq') continue;
    if (v === null || v === undefined) {
      if (conservarNulos.includes(k) && v === null) plano[k] = null;
      continue;
    }
    plano[k] = v;
  }
  const id = String(plano.id);
  return { ...plano, id, _id: id } as unknown as T;
}

/**
 * Cambios de un `update`: Mongo quitaba el campo con `undefined` (`$unset`);
 * Drizzle ignora las llaves `undefined`, así que aquí pasan a `null`.
 */
export function cambiosConNulos(cambios: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(cambios).map(([k, v]) => [k, v === undefined ? null : v]));
}

/** Lista de ids en un `in (…)` a mano (cuando va dentro de un `sql` crudo). */
export const listaSql = (ids: readonly string[]): SQL =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Atajo para columnas de fecha que llegan como cadena ISO desde `jsonb`. */
export function aFecha(v: unknown): Date | undefined {
  if (v === null || v === undefined) return undefined;
  return v instanceof Date ? v : new Date(String(v));
}

