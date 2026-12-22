import type { ClientSession } from 'mongoose';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import { esUnidadPg } from '../postgres/unidad-pg';

/**
 * La unidad de trabajo en Mongo es una `ClientSession` disfrazada de opaca.
 * Una unidad de Postgres (`BD_MOTOR=postgres`) no es una sesión de Mongo: un
 * repositorio que siga en Mongo la trata como «sin sesión».
 */
export function sesionDe(unidad?: UnidadDeTrabajo): ClientSession | undefined {
  if (esUnidadPg(unidad)) return undefined;
  return unidad as unknown as ClientSession | undefined;
}

export function comoUnidad(session?: ClientSession): UnidadDeTrabajo | undefined {
  return session as unknown as UnidadDeTrabajo | undefined;
}
