import { getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { CambioDocumento } from '../../domain/documento-electronico';
import { indiceDuplicado } from '../../../sales/infrastructure/postgres/comun';

/**
 * Piezas comunes de los repositorios Postgres de einvoicing.
 */

/** Una fecha de JS serializada en `jsonb` (`JSON.stringify(new Date())`). */
const ISO_DE_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * En Mongo los subdocumentos y los `Object` (Mixed) guardan `Date` y se leen como
 * `Date`; en `jsonb` quedan como texto ISO. Esto los devuelve a `Date` para que
 * el objeto salga con la misma forma. Solo se revive el formato exacto que
 * produce `Date#toJSON` (con milisegundos y `Z`).
 */
export function revivirFechas<T>(valor: T): T {
  if (typeof valor === 'string') return (ISO_DE_DATE.test(valor) ? new Date(valor) : valor) as T;
  if (Array.isArray(valor)) return valor.map(revivirFechas) as T;
  if (valor && typeof valor === 'object' && !(valor instanceof Date)) {
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, revivirFechas(v)])) as T;
  }
  return valor;
}

/**
 * Fila → objeto plano de dominio, el mismo que armaba `aPlano` en Mongo: sin
 * `businessId` ni `seq`, sin los campos nulos (en Mongo un campo sin valor no
 * existe; el texto vacío `''` sí sale), con las fechas de los `jsonb` como `Date` (salvo `SIN_REVIVIR`)
 * y con `id`/`_id` como cadena.
 */
/**
 * Columnas `jsonb` que NO se revive. En Mongo son `Object` (Mixed), que conserva el
 * tipo de cada valor tal como se escribió, y los servicios guardan ahí sus
 * instantes como TEXTO ISO (`respuestaDian.recibidaAt`; `iniciadaAt`, `enviadoAt`,
 * `listoMarcadoAt`… del `conjunto` de habilitación): Mongo los devolvía como texto.
 * Revivirlos rompía la línea «Validación DIAN» del PDF, que exige
 * `typeof === 'string'` (auditoría de einvoicing). El resto de los `jsonb`
 * (contingencia, candado de notas, resolución, entrega, correo, intento sin red)
 * recibe `Date` y se revive.
 */
const SIN_REVIVIR = new Set(['respuestaDian', 'conjunto']);

export function aPlanoEinv<T>(fila: object): T {
  const plano: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fila)) {
    if (k === 'businessId' || k === 'seq' || v === null || v === undefined) continue;
    plano[k] = v instanceof Date || SIN_REVIVIR.has(k) ? v : revivirFechas(v);
  }
  const id = String(plano.id);
  return { ...plano, id, _id: id } as unknown as T;
}

/**
 * Error con la forma del E11000 de Mongo (`code`, `keyPattern`, `message` con el
 * nombre del índice), que es lo que reconocen los servicios (`tipoDeChoque`,
 * `code === 11000`). `indices` traduce el nombre del índice de Postgres a la
 * llave y al nombre del índice de Mongo.
 */
export function traducirDuplicado(
  err: unknown,
  indices: Record<string, { keyPattern: Record<string, 1>; nombreMongo: string }>,
): unknown {
  const nombre = indiceDuplicado(err);
  if (nombre === null) return err;
  const conocido = indices[nombre];
  const keyPattern = conocido?.keyPattern ?? (nombre.endsWith('_pkey') ? { _id: 1 } : {});
  const indice = conocido?.nombreMongo ?? nombre;
  return Object.assign(new Error(`E11000 duplicate key error index: ${indice}`), {
    code: 11000,
    keyPattern,
    cause: err,
  });
}

/** Inserta y traduce el 23505 al E11000 que esperan los servicios. */
export async function insertarTraduciendo<T>(
  escribir: () => Promise<T>,
  indices: Record<string, { keyPattern: Record<string, 1>; nombreMongo: string }>,
): Promise<T> {
  try {
    return await escribir();
  } catch (err) {
    throw traducirDuplicado(err, indices);
  }
}

/** Valor de un `$set` para una columna: fechas a `Date` (el cast de Mongoose), textos tal cual. */
function valorDeColumna(col: PgColumn, valor: unknown): unknown {
  if (valor === null || valor === undefined) return null;
  if (col.columnType === 'PgTimestamp' && !(valor instanceof Date)) return new Date(valor as string | number);
  return valor;
}

const camino = (partes: readonly string[]): SQL => sql`${`{${partes.join(',')}}`}::text[]`;
const comoJsonb = (v: unknown): SQL => sql`${JSON.stringify(v ?? null)}::jsonb`;

/**
 * Traduce un cambio con la forma de los operadores de Mongo (`$set`, `$inc`,
 * `$unset`, rutas con punto) al `set` de un `update` de Drizzle, para aplicarlo
 * en UNA sentencia:
 *  - campo de primer nivel → la columna (`$unset` = `null`, `$inc` = `x + n`);
 *  - `a.b.c` con `a` jsonb → `jsonb_set`/`#-` sobre la columna, creando los
 *    intermedios que falten (como `$set` de Mongo).
 * Los campos que no son columnas se ignoran (el `strict` de Mongoose).
 */
export function setDeCambio(tabla: PgTable, cambio: CambioDocumento): Record<string, unknown> {
  const columnas = getTableColumns(tabla) as Record<string, PgColumn>;
  const salida: Record<string, unknown> = {};
  const expresiones = new Map<string, SQL>();
  const exprDe = (prop: string): SQL => expresiones.get(prop) ?? sql`${columnas[prop]!}`;

  const ops: [op: '$set' | '$inc' | '$unset', ruta: string, valor: unknown][] = [];
  for (const [r, v] of Object.entries(cambio.$set ?? {})) ops.push(['$set', r, v]);
  for (const [r, v] of Object.entries(cambio.$inc ?? {})) ops.push(['$inc', r, v]);
  for (const r of Object.keys(cambio.$unset ?? {})) ops.push(['$unset', r, undefined]);

  for (const [op, ruta, valor] of ops) {
    const [prop = '', ...resto] = ruta.split('.');
    const col = columnas[prop];
    if (!col || prop === 'id' || prop === 'businessId' || prop === 'seq') continue;
    if (resto.length === 0) {
      if (op === '$set') {
        if (valor !== undefined) salida[prop] = valorDeColumna(col, valor);
      } else if (op === '$unset') salida[prop] = null;
      else salida[prop] = sql`coalesce(${col}, 0) + ${Number(valor)}`;
      continue;
    }
    if (col.columnType !== 'PgJsonb') continue;
    let e = exprDe(prop);
    if (op === '$unset') {
      e = sql`(${e} #- ${camino(resto)})`;
    } else {
      e = sql`coalesce(${e}, '{}'::jsonb)`;
      for (let i = 1; i < resto.length; i++) {
        const p = camino(resto.slice(0, i));
        e = sql`jsonb_set(${e}, ${p}, coalesce(${e} #> ${p}, '{}'::jsonb), true)`;
      }
      const nuevo =
        op === '$set'
          ? comoJsonb(valor)
          : sql`to_jsonb(coalesce((${e} #>> ${camino(resto)})::numeric, 0) + ${Number(valor)})`;
      e = sql`jsonb_set(${e}, ${camino(resto)}, ${nuevo}, true)`;
    }
    expresiones.set(prop, e);
  }
  for (const [prop, e] of expresiones) salida[prop] = e;
  return salida;
}

/** `asc nulls first`: el orden ascendente de Mongo (los nulos y ausentes primero). */
export const ascNulosPrimero = (e: PgColumn | SQL): SQL => sql`${e} asc nulls first`;

/** Texto ISO de una fecha vista (Date o cadena) para compararla con la guardada en `jsonb`. */
export function isoDe(v: Date | string): string {
  return (v instanceof Date ? v : new Date(v)).toISOString();
}
