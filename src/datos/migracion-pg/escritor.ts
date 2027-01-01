import { and, inArray, ne } from 'drizzle-orm';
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
const esFalloDelDocumento = (err: unknown): boolean => err instanceof HijaRepetida || /^2[23]/.test(errorDePg(err).code ?? '');

/** `[clave, columna]` de la llave. Por nombre: en una llave compuesta Drizzle da otros objetos de columna. */
const columnasDeLlave = (pk: PgColumn[], tabla: PgTable): Array<[string, PgColumn]> =>
  columnasDe(tabla).filter(([, c]) => pk.some((p) => p.name === c.name));

const llave = (pk: PgColumn[], fila: Record<string, unknown>, tabla: PgTable): string => {
  return JSON.stringify(columnasDeLlave(pk, tabla).map(([k]) => fila[k]));
};

/**
 * Inserta varios documentos: primero la tabla principal y después las hijas, SOLO de las
 * cabeceras que entraron (una hija nueva bajo una cabecera vieja dejaría el documento a medias).
 * Devuelve los ids de las cabeceras que ya estaban.
 */
async function insertarDocumentos(tx: TxCopia, cop: Copiador, mapeados: ResultadoMapeo[]): Promise<{ nuevos: number; existentes: string[] }> {
  const pk = llavePrimaria(cop.tabla);
  const principales = mapeados.map((m) => m.filas.find((f) => f.tabla === cop.tabla)!.fila);
  const entraron = await insertarFilas(tx, cop, cop.tabla, principales);
  const nuevos = mapeados.filter((_, i) => entraron.has(llave(pk, principales[i]!, cop.tabla)));
  await insertarHijas(tx, cop, nuevos);
  const existentes = principales.filter((f) => !entraron.has(llave(pk, f, cop.tabla))).map((f) => String(f.id));
  return { nuevos: nuevos.length, existentes };
}

/** Inserta por tandas y devuelve las llaves de las filas que entraron (o se actualizaron). */
async function insertarFilas(tx: TxCopia, cop: Copiador, tabla: PgTable, filas: Record<string, unknown>[]): Promise<Set<string>> {
  const entraron = new Set<string>();
  const pk = llavePrimaria(tabla);
  const columnas = Object.fromEntries(columnasDeLlave(pk, tabla));
  const porSentencia = Math.max(1, Math.floor(PARAMETROS_MAXIMOS / columnasDe(tabla).length));
  for (let i = 0; i < filas.length; i += porSentencia) {
    const q = tx.insert(tabla).values(filas.slice(i, i + porSentencia) as never);
    const conflicto =
      tabla === cop.tabla && cop.alConflicto
        ? q.onConflictDoUpdate({ target: pk, set: cop.alConflicto(tabla) as never })
        : q.onConflictDoNothing({ target: pk });
    for (const f of await conflicto.returning(columnas)) entraron.add(llave(pk, f as Record<string, unknown>, tabla));
  }
  return entraron;
}

/** Hijas de los documentos, cada tabla en su orden. */
async function insertarHijas(tx: TxCopia, cop: Copiador, mapeados: ResultadoMapeo[]): Promise<void> {
  const porTabla = new Map<PgTable, Record<string, unknown>[]>();
  for (const h of cop.hijas ?? []) porTabla.set(h.tabla, []);
  for (const m of mapeados) {
    for (const { tabla, fila } of m.filas) {
      if (tabla === cop.tabla) continue;
      const lista = porTabla.get(tabla);
      if (!lista) throw new Error(`El copiador ${cop.nombre} produjo filas para una tabla no declarada.`);
      lista.push(fila);
    }
  }
  for (const [tabla, filas] of porTabla) {
    if (filas.length === 0) continue;
    const entraron = await insertarFilas(tx, cop, tabla, filas);
    // La cabecera es nueva: si una hija choca, su id es de otro documento. No se descarta en silencio.
    if (entraron.size !== filas.length) throw new HijaRepetida(getTableConfig(tabla).name);
  }
}

/** Una hija cuyo id ya existía bajo otra cabecera (p. ej. una base clonada de otra empresa). */
class HijaRepetida extends Error {
  constructor(tabla: string) {
    super(`el id de una fila de ${tabla} ya existe en otro documento`);
  }
}

/** De esos ids, los que pertenecen a OTRA empresa: no «ya estaban», es un choque de ids. */
async function idsDeOtraEmpresa(tx: TxCopia, tabla: PgTable, ids: string[], businessId: string | null): Promise<Set<string>> {
  const columnas = new Map(columnasDe(tabla).map(([, c]) => [c.name, c]));
  const [id, empresa] = [columnas.get('id'), columnas.get('business_id')];
  if (!businessId || !id || !empresa || ids.length === 0) return new Set();
  const filas = await tx.select({ id }).from(tabla).where(and(inArray(id, ids), ne(empresa, businessId)));
  // Con llave compuesta (empresa, id) el mismo id en otra empresa es legítimo.
  return llavePrimaria(tabla).length > 1 ? new Set() : new Set(filas.map((f) => String(f.id)));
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
    const existentes: string[] = [];
    const anotar = (r: { nuevos: number; existentes: string[] }): void => {
      insertados += r.nuevos;
      existentes.push(...r.existentes);
    };
    try {
      anotar(await tx.transaction((sp) => insertarDocumentos(sp, cop, buenos.map((b) => b.m))));
    } catch (err) {
      if (!esFalloDelDocumento(err)) throw err;
      // Algún documento del lote no cabe: se prueba uno por uno para saber cuál.
      for (const { doc, m } of buenos) {
        try {
          anotar(await tx.transaction((sp) => insertarDocumentos(sp, cop, [m])));
        } catch (e) {
          if (!esFalloDelDocumento(e)) throw e;
          problema(doc, motivoDe(e));
        }
      }
    }
    res.insertados += insertados;
    const ajenos = await idsDeOtraEmpresa(tx, cop.tabla, existentes, ctx.businessId);
    for (const id of ajenos) {
      res.problemas.push({ coleccion: cop.coleccion, id, motivo: 'el id ya existe en otra empresa (¿base clonada?)' });
    }
    res.yaEstaban += existentes.length - ajenos.size;
  }
  if (cop.despues) await cop.despues(tx, ctx);
  return res;
}
