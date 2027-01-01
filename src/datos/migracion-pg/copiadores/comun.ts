import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { columnasDe, filaDirecta, idComoTexto, idDeterminista, type OpcionesFila } from '../mapeo';
import type { ContextoMapeo, ContextoVerificacion, Documento, ResultadoMapeo, TxCopia, Verificacion } from '../tipos';

/** Ayudas compartidas por los copiadores de finanzas, ventas, catálogo, terceros y compras. */

export const numero = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));

/** Valor en una ruta con puntos (`offlineOverride.byUserId`). */
export function enRuta(doc: Documento, ruta: string): unknown {
  let actual: unknown = doc;
  for (const parte of ruta.split('.')) {
    if (actual === null || typeof actual !== 'object') return undefined;
    actual = (actual as Record<string, unknown>)[parte];
  }
  return actual;
}

/** Subdocumento como objeto plano, o `undefined` si no hay (o no es un objeto). */
export const sub = (v: unknown): Documento | undefined =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Documento) : undefined;

/** Un arreglo embebido que pasa a una tabla hija. */
export interface HijaEmbebida {
  tabla: PgTable;
  /** Ruta del arreglo en el documento (`lines`, `offlineOverride.faltantes`…). */
  arreglo: string;
  /** Clave de la columna que apunta a la cabecera (`payableId`, `saleId`…). */
  fk: string;
  /** Clave de la columna con la posición del renglón (`position`, `lineIndex`), si la hay. */
  posicion?: string;
  /** Texto que distingue los ids derivados de esta hija. */
  etiqueta: string;
  /** Usa el `_id` del subdocumento como id (recepciones de compra); si falta, deriva uno. */
  idPropio?: boolean;
  /** Ajusta el renglón antes de mapear. */
  preparar?: (item: Documento, cab: Documento) => Documento;
}

/** Filas de las hijas de un documento. Todo lo que no quepa va a `problemas`. */
export function filasHijas(
  doc: Documento,
  idCab: string,
  ctx: ContextoMapeo,
  hijas: HijaEmbebida[],
): ResultadoMapeo {
  const filas: ResultadoMapeo['filas'] = [];
  const problemas: string[] = [];
  for (const h of hijas) {
    const crudo = enRuta(doc, h.arreglo);
    if (crudo === undefined || crudo === null) continue;
    if (!Array.isArray(crudo)) {
      problemas.push(`${h.arreglo}: se esperaba un arreglo`);
      continue;
    }
    crudo.forEach((item, i) => {
      const d = sub(item);
      if (!d) {
        problemas.push(`${h.arreglo}[${i}]: se esperaba un objeto`);
        return;
      }
      const base = h.preparar ? h.preparar(d, doc) : d;
      const propio = h.idPropio ? idComoTexto(d._id) : undefined;
      const fijas: Record<string, unknown> = {
        id: propio ?? idDeterminista(h.etiqueta, idCab, String(i)),
        [h.fk]: idCab,
      };
      if (h.posicion) fijas[h.posicion] = i;
      const r = filaDirecta(h.tabla, { ...base, _id: undefined }, ctx, { fijas });
      problemas.push(...r.problemas.map((p) => `${h.arreglo}[${i}]: ${p}`));
      filas.push({ tabla: h.tabla, fila: r.fila });
    });
  }
  return { filas, problemas };
}

/** Cabecera + hijas (arreglos embebidos): un documento Mongo → filas de varias tablas. */
export function mapearConHijas(
  tabla: PgTable,
  doc: Documento,
  ctx: ContextoMapeo,
  hijas: HijaEmbebida[],
  opciones: OpcionesFila = {},
): ResultadoMapeo {
  const aparte = [...(opciones.aparte ?? []), ...hijas.map((h) => h.arreglo.split('.')[0]!)];
  const cab = filaDirecta(tabla, doc, ctx, { ...opciones, aparte });
  const idCab = typeof cab.fila.id === 'string' ? cab.fila.id : '';
  const h = filasHijas(doc, idCab, ctx, hijas);
  return { filas: [{ tabla, fila: cab.fila }, ...h.filas], problemas: [...cab.problemas, ...h.problemas] };
}

/** Columna de una tabla por su clave TS. */
export function col(tabla: PgTable, clave: string): PgColumn {
  const c = columnasDe(tabla).find(([k]) => k === clave)?.[1];
  if (!c) throw new Error(`Falta la columna ${clave}`);
  return c;
}

/** Resultado de `tx.execute` como lista de filas (postgres-js devuelve arreglo; PGlite, `{ rows }`). */
export async function filasDe<T = Record<string, unknown>>(tx: TxCopia, consulta: SQL): Promise<T[]> {
  const r = (await tx.execute(consulta)) as unknown as T[] | { rows: T[] };
  return Array.isArray(r) ? r : r.rows;
}

/** Un número desde un `select` de una sola cifra (`n`). */
export async function cifraPg(tx: TxCopia, consulta: SQL): Promise<number> {
  const [f] = await filasDe<{ n: string | number | null }>(tx, consulta);
  return Number(f?.n ?? 0);
}

/** Suma Mongo de una expresión sobre una colección (con filtro). */
export async function sumaMongo(
  c: ContextoVerificacion,
  coleccion: string,
  expresion: unknown,
  filtro: Documento = {},
): Promise<number> {
  const [r] = await c.fuente.agregar(c.base, coleccion, [{ $match: filtro }, { $group: { _id: null, s: { $sum: expresion } } }]);
  return Number(r?.s ?? 0);
}

/**
 * Contadores de `counters` (filtro por regex de `_id`) que quedaron por debajo del de Mongo:
 * Mongo = 0 atrasados, Postgres = los que lo están. Un contador nunca baja.
 */
export function contadoresNoBajan(nombre: string, regex: string, tablaContadores: PgTable): Verificacion {
  return {
    nombre,
    mongo: async () => 0,
    async pg(c) {
      const deMongo = await c.fuente.agregar(c.base, 'counters', [{ $match: { _id: { $regex: regex } } }]);
      const filas = await c.tx
        .select({ clave: col(tablaContadores, 'clave'), seq: col(tablaContadores, 'seq') })
        .from(tablaContadores)
        .where(and(eq(col(tablaContadores, 'businessId'), c.businessId!)));
      const enPg = new Map(filas.map((f) => [String(f.clave), Number(f.seq)]));
      return deMongo.filter((d) => (enPg.get(idComoTexto(d._id) ?? '') ?? -1) < numero(d.seq)).length;
    },
  };
}

/** Construye el `sql` de `a ~ regex` sin parámetros interpolados en la regex (viene de constantes). */
export const coincide = (columna: PgColumn, regex: string): SQL => sql`${columna} ~ ${regex}`;
