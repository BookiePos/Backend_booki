import { createHash } from 'node:crypto';
import { getTableColumns } from 'drizzle-orm';
import { getTableConfig, type PgColumn, type PgTable } from 'drizzle-orm/pg-core';
import type { ContextoMapeo, Documento } from './tipos';

/**
 * Piezas para convertir un documento de Mongo en la fila que escribiría el
 * repositorio Postgres de esa tabla. Todo puro: sin base de datos.
 */

type ConBson = { _bsontype?: string; toHexString?: () => string; toString: () => string };

const esBson = (v: unknown, tipo: string): v is ConBson =>
  typeof v === 'object' && v !== null && (v as ConBson)._bsontype === tipo;

/** ¿Es un `ObjectId` del driver? (se reconoce por `_bsontype`, sin importar la versión de bson). */
export const esObjectId = (v: unknown): v is ConBson & { toHexString: () => string } =>
  esBson(v, 'ObjectId') || esBson(v, 'ObjectID');

/**
 * Valor de Mongo → valor de Postgres, en profundidad: `ObjectId` → cadena hex,
 * `Decimal128`/`Long` → número. Fechas, textos, números y booleanos quedan igual.
 * Lo usan las columnas `jsonb` (tal cual, salvo los ObjectId, que `JSON.stringify` ya
 * volvería hex) y las referencias `Mixed` que mezclan ObjectId y cadena.
 */
export function normalizar(v: unknown): unknown {
  if (v === null || v === undefined) return v;
  if (esObjectId(v)) return v.toHexString();
  if (esBson(v, 'Decimal128') || esBson(v, 'Long')) return Number(v.toString());
  if (v instanceof Date || Buffer.isBuffer(v)) return v;
  if (Array.isArray(v)) return v.map(normalizar);
  if (typeof v === 'object') {
    // Binary/Timestamp y demás tipos de bson no se tocan.
    if (typeof (v as ConBson)._bsontype === 'string') return v;
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, normalizar(x)]));
  }
  return v;
}

/** `_id` de Mongo como texto: hex del ObjectId, o la cadena tal cual (`counters`, `login_fallos`). */
export function idComoTexto(id: unknown): string | undefined {
  if (id === undefined || id === null) return undefined;
  if (esObjectId(id)) return id.toHexString();
  return typeof id === 'string' ? id : String(id);
}

/**
 * Id de 24 hex derivado de una llave: para filas que en Mongo no tenían `_id`
 * propio (renglones embebidos, contadores). Determinista: copiar dos veces da
 * el mismo id y `on conflict do nothing` reconoce la fila.
 */
export function idDeterminista(...partes: string[]): string {
  return createHash('sha1').update(partes.join('\u0000')).digest('hex').slice(0, 24);
}

/** ¿La columna se llena sola (identidad o generada)? Nunca se escribe. */
function sePuebla(col: PgColumn): boolean {
  const c = col as unknown as { generatedIdentity?: unknown; generated?: unknown };
  return c.generatedIdentity !== undefined || c.generated !== undefined;
}

export interface OpcionesFila {
  /** Si el nombre del campo en Mongo difiere del de la columna: `{ columna: 'campoMongo' }`. */
  renombres?: Record<string, string>;
  /** Columnas que el mapeo propio ya llenó: se salta la lectura del documento. */
  fijas?: Record<string, unknown>;
  /** Campos del documento que el mapeo propio lleva a otra parte (hijas, aplanados): no son sobrantes. */
  aparte?: string[];
}

/**
 * Avisa de cada campo con valor que no tiene columna: se perdería en silencio.
 * `__v` (versión de Mongoose) y `_id` (va a `id`) no cuentan.
 */
export function avisarSobrantes(tabla: PgTable, doc: Documento, ctx: ContextoMapeo, opciones: OpcionesFila = {}): void {
  if (!ctx.avisar) return;
  const conocidos = new Set(['_id', '__v', ...(opciones.aparte ?? []), ...Object.values(opciones.renombres ?? {})]);
  for (const [clave, col] of columnasDe(tabla)) if (!sePuebla(col) && !opciones.renombres?.[clave]) conocidos.add(clave);
  for (const [k, v] of Object.entries(doc)) {
    if (v !== undefined && v !== null && !conocidos.has(k)) ctx.avisar(`${getTableConfig(tabla).name}: el campo «${k}» no tiene columna y no se copia`);
  }
}

/** `[clave, columna]` de una tabla, en el orden declarado. */
export const columnasDe = (tabla: PgTable): Array<[string, PgColumn]> =>
  Object.entries(getTableColumns(tabla)) as Array<[string, PgColumn]>;

/**
 * Fila de `tabla` desde el documento: cada columna toma el campo de igual nombre.
 *   - `id` ← `_id` (ObjectId → hex); `business_id` ← la empresa de la copia;
 *   - identidad (`seq`) se omite: Postgres la llena en el orden de inserción;
 *   - campo ausente → se omite (default de la tabla) o, si la columna es obligatoria
 *     y sin default, es un problema; `null` en columna no nula, también;
 *   - fechas a `Date`, números sin tocar, `jsonb` y `custom` tal cual (normalizados).
 * Nunca arregla un dato: lo que no cabe sale en `problemas`.
 */
export function filaDirecta(
  tabla: PgTable,
  doc: Documento,
  ctx: ContextoMapeo,
  opciones: OpcionesFila = {},
): { fila: Record<string, unknown>; problemas: string[] } {
  const fila: Record<string, unknown> = {};
  const problemas: string[] = [];
  avisarSobrantes(tabla, doc, ctx, opciones);
  for (const [clave, col] of columnasDe(tabla)) {
    if (sePuebla(col)) continue;
    if (opciones.fijas && clave in opciones.fijas) {
      fila[clave] = opciones.fijas[clave];
      continue;
    }
    if (clave === 'id') {
      const id = idComoTexto(doc._id);
      if (id === undefined) problemas.push('el documento no tiene _id');
      else fila.id = id;
      continue;
    }
    if (col.name === 'business_id') {
      if (!ctx.businessId) problemas.push('falta la empresa de la copia (business_id)');
      else fila[clave] = ctx.businessId;
      continue;
    }
    const campo = opciones.renombres?.[clave] ?? clave;
    const valor = normalizar(doc[campo]);
    if (valor === undefined || valor === null) {
      if (valor === null && !col.notNull) fila[clave] = null;
      else if (valor === null) problemas.push(`${campo}: null en una columna no nula`);
      else if (col.notNull && !col.hasDefault) problemas.push(`${campo}: campo obligatorio ausente`);
      else if (col.notNull && col.dataType === 'date') {
        // El default es `now()`: quedaría con la fecha de la copia.
        ctx.avisar?.(`${getTableConfig(tabla).name}: «${campo}» ausente, queda con la fecha de la copia`);
      }
      continue;
    }
    const r = coaccionar(col, valor, campo);
    if (r.problema) problemas.push(r.problema);
    else fila[clave] = r.valor;
  }
  return { fila, problemas };
}

/** Ajusta el TIPO (no el dato) a lo que la columna recibe; lo que no cabe, problema. */
function coaccionar(col: PgColumn, valor: unknown, campo: string): { valor?: unknown; problema?: string } {
  switch (col.dataType) {
    case 'date': {
      if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? { problema: `${campo}: fecha inválida` } : { valor };
      if (typeof valor === 'string' || typeof valor === 'number') {
        const f = new Date(valor);
        return Number.isNaN(f.getTime()) ? { problema: `${campo}: fecha inválida (${String(valor)})` } : { valor: f };
      }
      return { problema: `${campo}: se esperaba una fecha` };
    }
    case 'number': {
      if (typeof valor === 'number') return Number.isFinite(valor) ? { valor } : { problema: `${campo}: número no finito` };
      if (typeof valor === 'string' && valor.trim() !== '' && Number.isFinite(Number(valor))) return { valor: Number(valor) };
      return { problema: `${campo}: se esperaba un número` };
    }
    case 'boolean':
      return typeof valor === 'boolean' ? { valor } : { problema: `${campo}: se esperaba un booleano` };
    case 'string':
      return typeof valor === 'string' ? { valor } : { problema: `${campo}: se esperaba un texto` };
    case 'array':
      return Array.isArray(valor) && valor.every((x) => typeof x === 'string')
        ? { valor }
        : { problema: `${campo}: se esperaba un arreglo de textos` };
    default:
      // jsonb y tipos propios (`valorParametro`): tal cual.
      return { valor };
  }
}
