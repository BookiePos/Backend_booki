import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { getTableConfig, type PgColumn, type PgTable } from 'drizzle-orm/pg-core';
import { columnasDe } from './mapeo';
import type { ContextoVerificacion, Copiador, FilaVerificada, Verificacion } from './tipos';

/**
 * Comparación Mongo contra Postgres después de copiar una empresa (o el
 * control): conteos por colección y por tabla hija, sumas de dinero y
 * cantidades, y las verificaciones propias de cada copiador.
 */

/** Tolerancia: los `sum` de Mongo son double; los de Postgres, decimal exacto. Nunca pasa de un centavo. */
export const iguales = (a: number, b: number): boolean =>
  Math.abs(a - b) <= Math.min(0.01, 1e-6 + 1e-9 * Math.max(Math.abs(a), Math.abs(b)));

/** Campo de Mongo para sumar: si falta, el default de la columna (lo que Mongoose aplicaba al leer). */
const sumando = (ruta: string, col: PgColumn): unknown => ({ $ifNull: [`$${ruta}`, typeof col.default === 'number' ? col.default : 0] });

/** Columnas de estado: dos filas con los mismos importes pueden diferir solo en esto (venta anulada, asiento reversado). */
const CAMPOS_DE_ESTADO = ['status', 'estado'];

/** Cuántos valores de `campo` tienen distinto número de filas en las dos bases (Mongo = 0). */
function mismosEstados(cop: Copiador, campo: string, col: PgColumn): Verificacion {
  const porDefecto = typeof col.default === 'string' ? col.default : '';
  return {
    nombre: `valores de ${campo} con distinto conteo`,
    mongo: async () => 0,
    async pg(c) {
      const deMongo = await c.fuente.agregar(c.base, cop.coleccion, [
        { $match: cop.filtro ?? {} },
        { $group: { _id: { $ifNull: [`$${campo}`, porDefecto] }, n: { $sum: 1 } } },
      ]);
      const dePg = await c.tx
        .select({ v: sql<string>`coalesce(${col}, '')`, n: sql<string>`count(*)` })
        .from(cop.tabla)
        .where(and(dondeEmpresa(cop.tabla, c), cop.filtroPg))
        .groupBy(sql`1`);
      const m = new Map(deMongo.map((f) => [String(f._id), Number(f.n)]));
      const p = new Map(dePg.map((f) => [f.v, Number(f.n)]));
      return [...new Set([...m.keys(), ...p.keys()])].filter((k) => m.get(k) !== p.get(k)).length;
    },
  };
}

const nombreTabla = (t: PgTable): string => getTableConfig(t).name;

/** `where` de empresa para una tabla de empresa; sin él para las de control. */
function dondeEmpresa(tabla: PgTable, c: ContextoVerificacion) {
  const col = columnasDe(tabla).find(([, x]) => x.name === 'business_id')?.[1];
  return col && c.businessId ? eq(col, c.businessId) : undefined;
}

export async function contarEnPg(tabla: PgTable, c: ContextoVerificacion, extra?: SQL): Promise<number> {
  const [f] = await c.tx.select({ n: sql<string>`count(*)` }).from(tabla).where(and(dondeEmpresa(tabla, c), extra));
  return Number(f?.n ?? 0);
}

export async function sumarEnPg(tabla: PgTable, col: PgColumn, c: ContextoVerificacion, extra?: SQL): Promise<number> {
  const [f] = await c.tx.select({ s: sql<string>`coalesce(sum(${col}), 0)` }).from(tabla).where(and(dondeEmpresa(tabla, c), extra));
  return Number(f?.s ?? 0);
}

function columna(tabla: PgTable, clave: string): PgColumn {
  const col = columnasDe(tabla).find(([k]) => k === clave)?.[1];
  if (!col) throw new Error(`La tabla ${nombreTabla(tabla)} no tiene la columna ${clave}.`);
  return col;
}

const primero = (filas: Array<Record<string, unknown>>, campo: string): number => Number(filas[0]?.[campo] ?? 0);

/** Las verificaciones automáticas del copiador (conteos y sumas) más las propias. */
export function verificacionesDe(cop: Copiador): Array<Verificacion & { tabla: string }> {
  const filtro = cop.filtro ?? {};
  const salida: Array<Verificacion & { tabla: string }> = [];
  const agregar = (tabla: string, v: Verificacion) => salida.push({ ...v, tabla });

  agregar(nombreTabla(cop.tabla), {
    nombre: 'conteo',
    mongo: (c) => c.fuente.contar(c.base, cop.coleccion, filtro),
    async pg(c) {
      if (!cop.clavePg) return contarEnPg(cop.tabla, c, cop.filtroPg);
      const claves = (await c.fuente.agregar(c.base, cop.coleccion, [{ $match: filtro }, { $project: { _id: 1 } }])).map((d) => String(d._id));
      return claves.length === 0 ? 0 : contarEnPg(cop.tabla, c, and(cop.filtroPg, inArray(cop.clavePg, claves)));
    },
  });
  for (const campo of cop.sumas ?? []) {
    agregar(nombreTabla(cop.tabla), {
      nombre: `suma ${campo}`,
      mongo: async (c) =>
        primero(await c.fuente.agregar(c.base, cop.coleccion, [{ $match: filtro }, { $group: { _id: null, s: { $sum: sumando(campo, columna(cop.tabla, campo)) } } }]), 's'),
      pg: (c) => sumarEnPg(cop.tabla, columna(cop.tabla, campo), c, cop.filtroPg),
    });
  }
  for (const [clave, col] of columnasDe(cop.tabla)) {
    if (CAMPOS_DE_ESTADO.includes(clave)) agregar(nombreTabla(cop.tabla), mismosEstados(cop, clave, col));
  }
  for (const h of cop.hijas ?? []) {
    const arreglo = h.arreglo;
    if (arreglo) {
      agregar(nombreTabla(h.tabla), {
        nombre: 'conteo',
        mongo: async (c) =>
          primero(
            await c.fuente.agregar(c.base, cop.coleccion, [
              { $match: filtro },
              { $group: { _id: null, s: { $sum: { $size: { $ifNull: [`$${arreglo}`, []] } } } } },
            ]),
            's',
          ),
        pg: (c) => contarEnPg(h.tabla, c),
      });
      for (const campo of h.sumas ?? []) {
        agregar(nombreTabla(h.tabla), {
          nombre: `suma ${campo}`,
          mongo: async (c) =>
            primero(
              await c.fuente.agregar(c.base, cop.coleccion, [
                { $match: filtro },
                { $unwind: `$${arreglo}` },
                { $group: { _id: null, s: { $sum: sumando(`${arreglo}.${campo}`, columna(h.tabla, campo)) } } },
              ]),
              's',
            ),
          pg: (c) => sumarEnPg(h.tabla, columna(h.tabla, campo), c),
        });
      }
    }
  }
  for (const v of cop.verificaciones ?? []) agregar(nombreTabla(cop.tabla), v);
  return salida;
}

/** Corre las verificaciones del copiador y devuelve una fila OK/DIFERENCIA por cada una. */
export async function verificar(cop: Copiador, c: ContextoVerificacion): Promise<FilaVerificada[]> {
  const filas: FilaVerificada[] = [];
  for (const v of verificacionesDe(cop)) {
    const [mongo, pg] = [await v.mongo(c), await v.pg(c)];
    filas.push({ tabla: v.tabla, concepto: v.nombre, mongo, pg, ok: iguales(mongo, pg) });
  }
  return filas;
}
