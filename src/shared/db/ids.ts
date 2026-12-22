import { randomBytes } from 'node:crypto';

/**
 * IDs nuevos con el mismo formato que Mongo (decisión 3 del plan): 24 hex,
 * los 8 primeros son los segundos Unix (como un ObjectId), así los IDs nuevos
 * siguen ordenando por fecha y caben en las mismas URLs, JWT y referencias.
 * No depende de Mongoose: sobrevive a la fase 6.
 */
export function nuevoId(ahora: Date = new Date()): string {
  const segundos = Math.floor(ahora.getTime() / 1000);
  return segundos.toString(16).padStart(8, '0') + randomBytes(8).toString('hex');
}

const HEX24 = /^[0-9a-f]{24}$/i;

/** ¿Es un id válido (24 hex)? Equivale a `isValidObjectId` para las cadenas. */
export function esIdValido(id: unknown): id is string {
  return typeof id === 'string' && HEX24.test(id);
}
