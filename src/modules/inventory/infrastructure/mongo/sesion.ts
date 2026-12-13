import type { ClientSession } from 'mongoose';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';

/** La unidad de trabajo en Mongo es una `ClientSession` disfrazada de opaca. */
export function sesionDe(unidad?: UnidadDeTrabajo): ClientSession | undefined {
  return unidad as unknown as ClientSession | undefined;
}

export function comoUnidad(session?: ClientSession): UnidadDeTrabajo | undefined {
  return session as unknown as UnidadDeTrabajo | undefined;
}
