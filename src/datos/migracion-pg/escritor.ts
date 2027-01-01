import { getTableConfig, type PgColumn, type PgTable } from 'drizzle-orm/pg-core';
import { columnasDe, idComoTexto } from './mapeo';
import type {
  BaseMongo,
  ContextoMapeo,
  Copiador,
  Documento,
  FuenteMongo,
  Problema,
  ResultadoCopiador,
  ResultadoMapeo,
  TxCopia,
} from './tipos';

/** Documentos por lote (y por sentencia de insert, salvo que haya demasiados parámetros). */
export const TAMANO_LOTE = 500;
/** Postgres admite 65.535 parámetros por sentencia: se deja holgura. */
const PARAMETROS_MAXIMOS = 50_000;

/** Columnas de la llave primaria (simple o compuesta). */
export function llavePrimaria(tabla: PgTable): PgColumn[] {
  const cfg = getTableConfig(tabla);
  const compuesta = cfg.primaryKeys[0]?.columns;
  if (compuesta?.length) return compuesta as PgColumn[];
  return cfg.columns.filter((c) => c.primary) as PgColumn[];
}

/** Errores de pg en la cadena de `cause` (Drizzle envuelve el del driver). */
function errorDePg(err: unknown): { code?: string; message: string; constraint?: string } {
  let actual: unknown = err;
  let mejor: { code?: string; message: string; constraint?: string } = {
    message: err instanceof Error ? err.message : String(err),
  };
  for (let i = 0; i < 5 && actual && typeof actual === 'object'; i++) {
    const e = actual as { code?: unknown; message?: unknown; constraint_name?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof e.code === 'string') {
      const constraint = e.constraint_name ?? e.constraint;
      mejor = {
        code: e.code,
        message: typeof e.message === 'string' ? e.message : mejor.message,
        constraint: typeof constraint === 'string' ? constraint : undefined,
      };
    }
    actual = e.cause;
  }
  return mejor;
}

/**
 * Motivo legible de un fallo de inserción. Solo el mensaje del servidor
 * («violates check constraint "x"»): nunca la sentencia ni sus valores, que
 * Drizzle pega en el mensaje externo y pueden traer hashes o correos.
 */
export function motivoDe(err: unknown): string {
  const e = errorDePg(err);
  const nombre = e.constraint && !e.message.includes(e.constraint) ? ` (${e.constraint})` : '';
  return `${e.code ? `[${e.code}] ` : ''}${e.message}${nombre}`;
}

/** Los códigos 22 (dato inválido) y 23 (integridad) son del documento; el resto (conexión, permisos) aborta. */
const esFalloDelDocumento = (err: unknown): boolean => /^2[23]/.test(errorDePg(err).code ?? '');

/** Inserta las filas de varios documentos: cada tabla en su orden (principal, hijas), por tandas. */
async function insertarDocumentos(tx: TxCopia, cop: Copiador, mapeados: ResultadoMapeo[]): Promise<{ nuevos: number; tocados: number }> {
  const porTabla = new Map<PgTable, Record<string, unknown>[]>();
  const orden: PgTable[] = [cop.tabla, ...(cop.hijas ?? []).map((h) => h.tabla)];
  for (const t of orden) porTabla.set(t, []);
  for (const m of mapeados) {
    for (const { tabla, fila } of m.filas) {
      const lista = porTabla.get(tabla);
      if (!lista) throw new Error(`El copiador ${cop.nombre} produjo filas para una tabla no declarada.`);
      lista.push(fila);
    }
  }
  let tocados = 0;
  for (const [tabla, filas] of porTabla) {
    if (filas.length === 0) continue;
    const pk = llavePrimaria(tabla);
    const porSentencia = Math.max(1, Math.floor(PARAMETROS_MAXIMOS / columnasDe(tabla).length));
    for (let i = 0; i < filas.length; i += porSentencia) {
      const q = tx.insert(tabla).values(filas.slice(i, i + porSentencia) as never);
      const conflicto =
        tabla === cop.tabla && cop.alConflicto
          ? q.onConflictDoUpdate({ target: pk, set: cop.alConflicto(tabla) as never })
          : q.onConflictDoNothing({ target: pk });
      const devueltas = await conflicto.returning({ pk: pk[0]! });
      if (tabla === cop.tabla) tocados += devueltas.length;
    }
  }
  return { nuevos: tocados, tocados };
}

/**
 * Copia una colección completa a su tabla (y sus hijas), en orden de `_id`,
 * por lotes y con `on conflict do nothing` sobre la llave primaria: repetir la
 * copia no duplica. Solo la PK se ignora; cualquier otro índice único violado
 * (origen vivo duplicado, correo repetido) es un fallo del documento y se
 * reporta con su `_id`, sin copiarlo a medias (cada documento va en su propio
 * savepoint cuando el lote falla).
 */
export async function copiarColeccion(
  tx: TxCopia,
  fuente: FuenteMongo,
  base: BaseMongo,
  cop: Copiador,
  ctx: ContextoMapeo,
  tamano: number = TAMANO_LOTE,
): Promise<ResultadoCopiador> {
  const res: ResultadoCopiador = {
    nombre: cop.nombre,
    coleccion: cop.coleccion,
    leidos: 0,
    insertados: 0,
    yaEstaban: 0,
    problemas: [],
    avisos: {},
  };
  const conAvisos: ContextoMapeo = {
    ...ctx,
    avisar: (a) => {
      res.avisos[a] = (res.avisos[a] ?? 0) + 1;
    },
  };
  const problema = (doc: Documento, motivo: string): void => {
    res.problemas.push({ coleccion: cop.coleccion, id: idComoTexto(doc._id) ?? '(sin _id)', motivo } satisfies Problema);
  };

  for await (const lote of fuente.lotes(base, cop.coleccion, tamano, cop.filtro)) {
    res.leidos += lote.length;
    const buenos: Array<{ doc: Documento; m: ResultadoMapeo }> = [];
    for (const doc of lote) {
      let m: ResultadoMapeo;
      try {
        m = cop.mapear(doc, conAvisos);
      } catch (err) {
        problema(doc, `no se pudo convertir: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      if (m.problemas.length > 0) problema(doc, m.problemas.join('; '));
      else buenos.push({ doc, m });
    }
    if (buenos.length === 0) continue;

    let insertados = 0;
    let fallidos = 0;
    try {
      insertados = (await tx.transaction((sp) => insertarDocumentos(sp, cop, buenos.map((b) => b.m)))).nuevos;
    } catch (err) {
      if (!esFalloDelDocumento(err)) throw err;
      // Algún documento del lote no cabe: se prueba uno por uno para saber cuál.
      for (const { doc, m } of buenos) {
        try {
          insertados += (await tx.transaction((sp) => insertarDocumentos(sp, cop, [m]))).nuevos;
        } catch (e) {
          if (!esFalloDelDocumento(e)) throw e;
          fallidos++;
          problema(doc, motivoDe(e));
        }
      }
    }
    res.insertados += insertados;
    res.yaEstaban += buenos.length - insertados - fallidos;
  }
  if (cop.despues) await cop.despues(tx, ctx);
  return res;
}
