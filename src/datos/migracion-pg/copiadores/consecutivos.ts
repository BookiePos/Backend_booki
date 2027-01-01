import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { salesCounters } from '../../../modules/sales/infrastructure/postgres/sales.schema';
import { filaDirecta, idComoTexto, idDeterminista } from '../mapeo';
import type { ContextoVerificacion, Copiador, TxCopia, Verificacion } from '../tipos';
import { col, contadoresNoBajan, numero } from './comun';

/**
 * Consecutivos de `counters` que viven en `sales_counters` (ventas, cuentas, series offline,
 * llaves de idempotencia y órdenes de compra). Regla: `seq = greatest(contador de Mongo,
 * mayor consecutivo existente)`; nunca baja, nunca «mayor + 1».
 */

/** De dónde sale «el mayor consecutivo ya usado» de una clave de contador. */
export interface OrigenConsecutivo {
  /** Prefijo de la clave (`sale:`) o la clave entera (`purchase_order`). */
  prefijoClave: string;
  /** Una clave por sede (`<prefijo><sedeId>`) o una sola para la empresa. */
  porSede: boolean;
  /** Colección Mongo con los documentos numerados, y el campo con la sede. */
  coleccion: string;
  campoSede?: string;
  /** Expresión Mongo (agregación) → el número del documento (long) o null si no aplica. */
  numeroMongo: unknown;
  /** Tabla Postgres y la expresión SQL equivalente (bigint o null). */
  tabla: PgTable;
  columnaSede: PgColumn;
  numeroPg: SQL;
}

/** Número dentro de un texto con una captura (`FV-000123` con `^FV-([0-9]+)$`). */
export function numeroEnTexto(campoMongo: string, columna: PgColumn, regex: string): Pick<OrigenConsecutivo, 'numeroMongo' | 'numeroPg'> {
  return {
    numeroMongo: {
      $let: {
        vars: { m: { $regexFind: { input: `$${campoMongo}`, regex } } },
        in: { $toLong: { $arrayElemAt: ['$$m.captures', 0] } },
      },
    },
    numeroPg: sql`substring(${columna} from ${regex})::bigint`,
  };
}

const claveDe = (o: OrigenConsecutivo, sede: string | null): string => (o.porSede ? `${o.prefijoClave}${sede ?? ''}` : o.prefijoClave);

/** Mayor consecutivo por clave en Postgres (lo ya copiado). */
async function mayoresPg(tx: TxCopia, empresa: string, o: OrigenConsecutivo): Promise<Map<string, number>> {
  const donde = and(eq(col(o.tabla, 'businessId'), empresa), sql`${o.numeroPg} is not null`);
  const filas = o.porSede
    ? await tx.select({ sede: o.columnaSede, mayor: sql<string>`max(${o.numeroPg})` }).from(o.tabla).where(donde).groupBy(o.columnaSede)
    : await tx.select({ sede: sql<string | null>`null`, mayor: sql<string>`max(${o.numeroPg})` }).from(o.tabla).where(donde);
  const mapa = new Map<string, number>();
  for (const f of filas) if (f.mayor !== null && f.mayor !== undefined) mapa.set(claveDe(o, f.sede as string | null), Number(f.mayor));
  return mapa;
}

/** Mayor consecutivo por clave en Mongo (todo lo que hay, copiable o no). */
async function mayoresMongo(c: ContextoVerificacion, o: OrigenConsecutivo): Promise<Map<string, number>> {
  const filas = await c.fuente.agregar(c.base, o.coleccion, [
    { $group: { _id: o.porSede ? `$${o.campoSede ?? 'sedeId'}` : null, max: { $max: o.numeroMongo } } },
  ]);
  const mapa = new Map<string, number>();
  for (const f of filas) {
    if (f.max === null || f.max === undefined) continue;
    // La misma sede puede venir en dos grupos (ObjectId y cadena): manda el mayor.
    const clave = claveDe(o, o.porSede ? (idComoTexto(f._id) ?? '') : null);
    mapa.set(clave, Math.max(mapa.get(clave) ?? 0, numero(f.max)));
  }
  return mapa;
}

const escapar = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const regexClave = (o: OrigenConsecutivo): string => `^${escapar(o.prefijoClave)}${o.porSede ? '' : '$'}`;

/**
 * El siguiente consecutivo debe ser el mismo en las dos bases, sumado sobre todas las claves
 * del grupo. Mongo: `$inc` sobre el contador, y si quedó atrás el índice único obliga a pasar
 * el mayor: `greatest(contador, mayor) + 1`. Postgres: `seq + 1` de la fila copiada.
 */
export function siguienteConsecutivo(o: OrigenConsecutivo & { nombre: string }): Verificacion {
  return {
    nombre: o.nombre,
    async mongo(c) {
      const contadores = await c.fuente.agregar(c.base, 'counters', [{ $match: { _id: { $regex: regexClave(o) } } }]);
      const mayores = await mayoresMongo(c, o);
      const claves = new Set<string>([...contadores.map((d) => idComoTexto(d._id) ?? ''), ...mayores.keys()]);
      let total = 0;
      for (const k of claves) {
        const delContador = numero(contadores.find((d) => idComoTexto(d._id) === k)?.seq);
        total += Math.max(delContador, mayores.get(k) ?? 0) + 1;
      }
      return total;
    },
    async pg(c) {
      const filas = await c.tx
        .select({ clave: salesCounters.clave, seq: salesCounters.seq })
        .from(salesCounters)
        .where(and(eq(salesCounters.businessId, c.businessId!), sql`${salesCounters.clave} ~ ${regexClave(o)}`));
      return filas.reduce((t, f) => t + Number(f.seq) + 1, 0);
    },
  };
}

export interface OpcionesContadorVentas {
  nombre: string;
  /** Regex (POSIX/JS) de las claves de `counters` que copia este copiador. */
  regex: string;
  /** Claves cuyo contador se sube al mayor consecutivo ya copiado. */
  bumps: OrigenConsecutivo[];
  /** Verificaciones propias (además de conteo y «no bajan»). */
  verificaciones?: Verificacion[];
}

/**
 * Copiador de las claves de `counters` que van a `sales_counters`. Cada módulo se queda con
 * un grupo de claves (filtro disjunto): la tabla es compartida, así que el conteo automático
 * se limita con `filtroPg`.
 */
export function contadorDeVentas(o: OpcionesContadorVentas): Copiador {
  return {
    nombre: o.nombre,
    alcance: 'empresa',
    coleccion: 'counters',
    filtro: { _id: { $regex: o.regex } },
    tabla: salesCounters,
    filtroPg: sql`${salesCounters.clave} ~ ${o.regex}`,
    clavePg: salesCounters.clave,
    verificaciones: [contadoresNoBajan(`${o.nombre}: contadores por debajo de Mongo`, o.regex, salesCounters), ...(o.verificaciones ?? [])],
    mapear(doc, ctx) {
      const clave = idComoTexto(doc._id) ?? '';
      const { fila, problemas } = filaDirecta(salesCounters, doc, ctx, {
        fijas: { id: idDeterminista('contador', ctx.businessId ?? '', clave), clave },
      });
      return { filas: [{ tabla: salesCounters, fila }], problemas };
    },
    // Nunca baja un contador: `seq = greatest(lo que ya hay, lo que trae Mongo)`.
    alConflicto: () => ({ seq: sql`greatest(${salesCounters.seq}, excluded.seq)` }),
    async despues(tx, ctx) {
      const empresa = ctx.businessId!;
      for (const b of o.bumps) {
        for (const [clave, mayor] of await mayoresPg(tx, empresa, b)) {
          if (!(mayor > 0)) continue;
          await tx
            .insert(salesCounters)
            .values({ id: idDeterminista('contador', empresa, clave), businessId: empresa, clave, seq: mayor })
            .onConflictDoUpdate({
              target: [salesCounters.businessId, salesCounters.clave],
              set: { seq: sql`greatest(${salesCounters.seq}, excluded.seq)` },
            });
        }
      }
    },
  };
}
