import { Types } from 'mongoose';

/** Un documento de Mongoose, o lo que se le parece, que sabe volverse objeto. */
export interface ConToObject {
  toObject(): unknown;
}

/**
 * Documento de Mongoose → objeto plano de dominio: `id` y `_id` como cadena
 * (el segundo es el alias legado que lee el contrato HTTP) y las referencias
 * `camposId` también como cadena. El resto pasa tal cual, así que el JSON que
 * sale es el que salía.
 */
export function aPlano<T>(doc: ConToObject, camposId: readonly string[] = []): T {
  const obj = { ...(doc.toObject() as Record<string, unknown> & { _id: Types.ObjectId }) };
  const id = String(obj._id);
  for (const campo of camposId) {
    const valor = obj[campo];
    if (valor !== undefined && valor !== null) obj[campo] = String(valor);
  }
  return { ...obj, id, _id: id } as unknown as T;
}

/** Un id de cadena como ObjectId (los repositorios hablan en cadenas hacia fuera). */
export function oid(id: string): Types.ObjectId {
  return new Types.ObjectId(id);
}

export const idValido = (id: string): boolean => Types.ObjectId.isValid(id);
