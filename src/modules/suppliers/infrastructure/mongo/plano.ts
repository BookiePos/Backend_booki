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
