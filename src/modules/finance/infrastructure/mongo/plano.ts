import { Types } from 'mongoose';
import { RegistroDuplicadoError } from '../../domain/finanzas';

/** Un documento de Mongoose, o lo que se le parece, que sabe volverse objeto. */
export interface ConToObject {
  toObject(): unknown;
}

/**
 * Documento de Mongoose → objeto plano de dominio: `id` y `_id` como cadena
 * (el segundo es el alias legado que lee el contrato HTTP) y las referencias
 * `camposId` también como cadena. El resto del documento pasa tal cual, así
 * que el JSON que sale es el que salía.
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

export const oids = (ids: readonly string[]): Types.ObjectId[] => ids.map(oid);

/** `{ sedeId: { $in } }` si hay alcance; vacío si no (`null`/ausente = todas las sedes). */
export function filtroSedes(sedeIds: readonly string[] | null | undefined): Record<string, unknown> {
  return sedeIds ? { sedeId: { $in: oids(sedeIds) } } : {};
}

/** ¿El error es un duplicado por índice único de Mongo (E11000)? */
export function esDuplicado(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}

/** Ejecuta una escritura y traduce el E11000 al error de dominio. */
export async function conDuplicado<T>(escribir: () => Promise<T>, mensaje?: string): Promise<T> {
  try {
    return await escribir();
  } catch (err) {
    if (esDuplicado(err)) throw new RegistroDuplicadoError(mensaje);
    throw err;
  }
}

/** Rango de fechas YYYY-MM-DD de un filtro (`$gte`/`$lte`), o nada si no hay límites. */
export function filtroFechas(desde?: string, hasta?: string): Record<string, string> | undefined {
  if (!desde && !hasta) return undefined;
  const rango: Record<string, string> = {};
  if (desde) rango.$gte = desde;
  if (hasta) rango.$lte = hasta;
  return rango;
}

/**
 * Asigna al documento cada cambio presente (`undefined` = no tocar). Las claves
 * en `refs` se convierten de cadena a ObjectId; `null` en ellas quita el campo.
 */
export function aplicar(
  doc: Record<string, unknown>,
  cambios: Record<string, unknown>,
  refs: readonly string[] = [],
): void {
  for (const [campo, valor] of Object.entries(cambios)) {
    if (valor === undefined) continue;
    if (refs.includes(campo)) doc[campo] = valor === null ? undefined : oid(valor as string);
    else doc[campo] = valor;
  }
}
