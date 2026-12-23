import { sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { AplicadoData, DecisionLineaData, HistorialData, PaginaData } from '../../domain/factura-escaneada';

/**
 * Error de duplicado con la forma del E11000 de Mongo (`code: 11000`), el que
 * ya entiende el resto de la app.
 */
export function errorDuplicado(indice: string): Error {
  return Object.assign(new Error(`E11000 duplicate key error: ${indice}`), { code: 11000 });
}

/**
 * Una fecha de JS serializada en `jsonb` (`Date#toJSON`). En Mongo los
 * subdocumentos con campo `Date` (`pages[].extractedAt`, `history[].at`) la
 * devuelven como `Date`; en `jsonb` queda texto. Solo se revive ESOS campos:
 * `draft` y `pages[].raw` son `Object` (Mixed) y devuelven lo que se escribió.
 */
const reviveFecha = (v: unknown): unknown => (typeof v === 'string' ? new Date(v) : v);

export const paginasDesdeFila = (paginas: PaginaData[]): PaginaData[] =>
  paginas.map((p) => (p.extractedAt === undefined ? p : { ...p, extractedAt: reviveFecha(p.extractedAt) as Date }));

export const historialDesdeFila = (h: HistorialData[]): HistorialData[] =>
  h.map((e) => (e.at === undefined ? e : { ...e, at: reviveFecha(e.at) as Date }));

/** Los defaults que Mongoose pone al leer un renglón de decisión. */
export const decisionesDesdeFila = (ds: DecisionLineaData[]): DecisionLineaData[] =>
  ds.map((d) => ({ ...d, target: d.target ?? 'inventory', createProduct: d.createProduct ?? false, inPurchaseUnits: d.inPurchaseUnits ?? false }));

/** `appliedTo` con los defaults del subdocumento (`expenseIds` y `createdProductIds` en `[]`). */
export const aplicadoDesdeFila = (a: Partial<AplicadoData> | null): AplicadoData => ({
  expenseIds: [],
  createdProductIds: [],
  ...(a ?? {}),
});

/** `a && array['x','y']::text[]` con los ids como parámetros (una lista vacía no cruza con nada). */
export function cruzaCon(columna: PgColumn, ids: readonly string[]): SQL {
  const lista = ids.length ? sql.join(ids.map((i) => sql`${i}`), sql`, `) : sql``;
  return sql`${columna} && array[${lista}]::text[]`;
}
