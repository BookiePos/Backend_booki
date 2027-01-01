import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { salesCounters } from '../../../modules/sales/infrastructure/postgres/sales.schema';
import { idComoTexto, idDeterminista } from '../mapeo';
import { sumarEnPg } from '../verificacion';
import type { ContextoVerificacion, Documento, TxCopia, Verificacion } from '../tipos';

/**
 * Piezas compartidas por los copiadores de producción, restaurante, nómina,
 * factura electrónica, billing e invoice-scan (tanda 3 «resto»).
 */

export const numero = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));

/** Filas de un `execute` crudo: postgres-js devuelve un arreglo; PGlite, `{ rows }`. */
export function filasDe<T>(r: unknown): T[] {
  return (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[];
}

/**
 * Suma de un campo cuyo nombre en Mongo difiere del de la columna (`totals.neto` →
 * `totalsNeto`, `totales.devengadosCentavos` dentro de un `jsonb`…). `arreglo` hace
 * `$unwind` antes de sumar (renglones embebidos). Del lado Postgres, una columna
 * (`columna`) o una expresión SQL sobre la tabla (`expresion`).
 */
export function sumaMongoContraPg(o: {
  nombre: string;
  coleccion: string;
  rutaMongo: string;
  arreglo?: string;
  filtro?: Documento;
  tabla: PgTable;
  columna?: PgColumn;
  expresion?: SQL;
}): Verificacion {
  return {
    nombre: o.nombre,
    async mongo(c) {
      const pipeline: Documento[] = [{ $match: o.filtro ?? {} }];
      if (o.arreglo) pipeline.push({ $unwind: `$${o.arreglo}` });
      pipeline.push({ $group: { _id: null, s: { $sum: `$${o.rutaMongo}` } } });
      const [r] = await c.fuente.agregar(c.base, o.coleccion, pipeline);
      return numero(r?.s);
    },
    async pg(c) {
      if (o.columna) return sumarEnPg(o.tabla, o.columna, c);
      return sumarExpresion(o.tabla, o.expresion!, c);
    },
  };
}

async function sumarExpresion(tabla: PgTable, expr: SQL, c: ContextoVerificacion): Promise<number> {
  const col = (tabla as unknown as Record<string, PgColumn>).businessId;
  const [f] = await c.tx
    .select({ s: sql<string>`coalesce(sum(${expr}), 0)` })
    .from(tabla)
    .where(col && c.businessId ? eq(col, c.businessId) : undefined);
  return Number(f?.s ?? 0);
}

// ─── Consecutivos legibles «PREFIJO-n» (OP-000001, CMD-000001) ─────────────────

/** Mayor n de los `<prefijo>-n` de una colección de Mongo (0 si no hay). */
export async function mayorLegibleMongo(c: ContextoVerificacion, coleccion: string, prefijo: string): Promise<number> {
  const [r] = await c.fuente.agregar(c.base, coleccion, [
    { $match: { number: { $regex: `^${prefijo}-[0-9]+$` } } },
    { $group: { _id: null, max: { $max: { $toLong: { $substrCP: ['$number', prefijo.length + 1, 30] } } } } },
  ]);
  return numero(r?.max);
}

/** Mayor n de los `<prefijo>-n` copiados a Postgres (0 si no hay), como expresión. */
export const mayorLegiblePg = (tabla: PgTable, columnas: { number: PgColumn; businessId: PgColumn }, prefijo: string, empresa: string): SQL =>
  sql`coalesce((select max(substring(${columnas.number} from ${prefijo.length + 2}::int)::bigint) from ${tabla}
    where ${columnas.businessId} = ${empresa} and ${columnas.number} ~ ${`^${prefijo}-[0-9]+$`}), 0)`;

// ─── Contadores en `sales_counters` (Mongo: colección `counters`) ─────────────

/** Fila de `sales_counters` para una clave de `counters`. Mismo id determinista que el libro. */
export function idContador(empresa: string, clave: string): string {
  return idDeterminista('contador', empresa, clave);
}

/**
 * Sube (o crea) un contador a `valor`: `seq = greatest(seq, valor)`. Nunca lo baja
 * ni lo pone en «mayor + 1»: el siguiente sale `valor + 1`, como en Mongo.
 */
export async function subirContador(tx: TxCopia, empresa: string, clave: string, valor: SQL | number): Promise<void> {
  await tx.execute(sql`
    insert into ${salesCounters} (id, business_id, clave, seq)
    select ${idContador(empresa, clave)}, ${empresa}, ${clave}, m.valor
    from (select (${valor})::bigint as valor) m
    where m.valor > 0
    on conflict (business_id, clave) do update set seq = greatest("sales_counters"."seq", excluded.seq)`);
}

/** Contadores de Postgres de la empresa que cumplen `donde`: clave → seq. */
export async function contadoresPg(c: ContextoVerificacion, donde: SQL): Promise<Map<string, number>> {
  const filas = await c.tx
    .select({ clave: salesCounters.clave, seq: salesCounters.seq })
    .from(salesCounters)
    .where(and(eq(salesCounters.businessId, c.businessId!), donde));
  return new Map(filas.map((f) => [f.clave, Number(f.seq)]));
}

/** Contadores de Mongo que cumplen `filtro`: clave → seq. */
export async function contadoresMongo(c: ContextoVerificacion, filtro: Documento): Promise<Map<string, number>> {
  const docs = await c.fuente.agregar(c.base, 'counters', [{ $match: filtro }]);
  return new Map(docs.map((d) => [idComoTexto(d._id) ?? '', numero(d.seq)]));
}

/**
 * Dos verificaciones por grupo de contadores, a partir del `seq` que Mongo dejaría
 * efectivo en cada clave (`esperado`) y el que quedó en Postgres:
 *   - «siguiente consecutivo (suma por clave)»: Σ (seq + 1) en ambos lados;
 *   - «claves con siguiente consecutivo distinto»: 0 en Mongo; en Postgres, cuántas
 *     claves no dan el mismo siguiente número (incluidas las que faltan o sobran).
 */
export function verificacionesDeContadores(
  esperado: (c: ContextoVerificacion) => Promise<Map<string, number>>,
  donde: SQL,
): Verificacion[] {
  return [
    {
      nombre: 'siguiente consecutivo (suma por clave)',
      mongo: async (c) => [...(await esperado(c)).values()].reduce((s, v) => s + v + 1, 0),
      pg: async (c) => [...(await contadoresPg(c, donde)).values()].reduce((s, v) => s + v + 1, 0),
    },
    {
      nombre: 'claves con siguiente consecutivo distinto',
      mongo: async () => 0,
      async pg(c) {
        const [m, p] = [await esperado(c), await contadoresPg(c, donde)];
        const claves = new Set([...m.keys(), ...p.keys()]);
        return [...claves].filter((k) => m.get(k) !== p.get(k)).length;
      },
    },
  ];
}
