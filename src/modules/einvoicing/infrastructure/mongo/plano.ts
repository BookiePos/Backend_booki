import { Types } from 'mongoose';

/** Un documento de Mongoose, o lo que se le parece, que sabe volverse objeto. */
export interface ConToObject {
  toObject(): unknown;
}

const esObjectId = (v: unknown): v is Types.ObjectId =>
  v instanceof Types.ObjectId || (typeof v === 'object' && v !== null && (v as { _bsontype?: string })._bsontype === 'ObjectId');

/** Cada ObjectId del árbol pasa a cadena; fechas, números y demás quedan tal cual. */
function aCadenas(valor: unknown): unknown {
  if (esObjectId(valor)) return String(valor);
  if (valor instanceof Date) return valor;
  if (Array.isArray(valor)) return valor.map(aCadenas);
  if (valor && typeof valor === 'object') {
    return Object.fromEntries(Object.entries(valor as Record<string, unknown>).map(([k, v]) => [k, aCadenas(v)]));
  }
  return valor;
}

/**
 * Documento de Mongoose (o `lean`) → objeto plano de dominio: `id` y `_id`
 * como cadena (el segundo es el alias legado que lee el contrato HTTP) y toda
 * referencia (`ObjectId`, también dentro de arreglos y subdocumentos) como
 * cadena. El resto pasa tal cual, así que el JSON que sale es el que salía.
 */
export function aPlano<T>(doc: ConToObject | Record<string, unknown>): T {
  const obj = (typeof (doc as ConToObject).toObject === 'function' ? (doc as ConToObject).toObject() : doc) as Record<string, unknown>;
  const plano = aCadenas(obj) as Record<string, unknown>;
  const id = String(plano._id);
  return { ...plano, id, _id: id } as unknown as T;
}

/** Un id de cadena como ObjectId (los repositorios hablan en cadenas hacia fuera). */
export function oid(id: string): Types.ObjectId {
  return new Types.ObjectId(id);
}

export const idValido = (id: string): boolean => Types.ObjectId.isValid(id);

/** ¿El error es el choque de un índice único de Mongo (11000)? */
export function esClaveDuplicada(err: unknown): err is { code: number; keyPattern?: Record<string, unknown>; message?: string } {
  return (err as { code?: number })?.code === 11000;
}

/**
 * Las referencias de un documento nuevo, de cadena a ObjectId. Con Mongoose 9
 * los `@Prop({ type: Types.ObjectId })` quedan Mixed y NO convierten, así que
 * el repositorio lo hace: lo guardado debe ser lo que guardaba el servicio antes
 * (ObjectId) para que los filtros con `oid(...)` lo encuentren.
 *
 * Cada ruta es de puntos y atraviesa arreglos (`lines.consumedLots.lotId`).
 * Solo se convierten cadenas que son un ObjectId válido de 24 hex; lo demás
 * (ausentes, `null`, ya-ObjectId) queda tal cual. No muta la entrada.
 */
export function conObjectIds<T>(datos: T, rutas: readonly string[]): T {
  const convertir = (valor: unknown, partes: readonly string[]): unknown => {
    if (Array.isArray(valor)) return valor.map((v) => convertir(v, partes));
    if (valor === null || typeof valor !== 'object' || valor instanceof Date || esObjectId(valor)) return valor;
    const [campo = '', ...resto] = partes;
    const obj = valor as Record<string, unknown>;
    if (!(campo in obj)) return valor;
    const actual = obj[campo];
    if (resto.length > 0) return { ...obj, [campo]: convertir(actual, resto) };
    const aId = (v: unknown): unknown =>
      typeof v === 'string' && /^[0-9a-fA-F]{24}$/.test(v) ? new Types.ObjectId(v) : v;
    return { ...obj, [campo]: Array.isArray(actual) ? actual.map(aId) : aId(actual) };
  };
  return rutas.reduce((acc, ruta) => convertir(acc, ruta.split('.')), datos as unknown) as T;
}

/**
 * Asigna al documento cada cambio presente: `undefined` = no tocar, `null` =
 * quitar el campo. Las claves en `refs` pasan de cadena a ObjectId (el esquema
 * las deja Mixed y no convierte, así que queda guardado lo que guardaba el
 * servicio antes: ObjectId).
 */
export function aplicar(
  doc: { set(campo: string, valor: unknown): unknown },
  cambios: Record<string, unknown>,
  refs: readonly string[] = [],
): void {
  for (const [campo, valor] of Object.entries(cambios)) {
    if (valor === undefined) continue;
    if (valor === null) doc.set(campo, undefined);
    else doc.set(campo, refs.includes(campo) ? oid(valor as string) : valor);
  }
}
