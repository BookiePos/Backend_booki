import { NotImplementedException } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import { esUnidadPg } from '../postgres/unidad-pg';

/**
 * La unidad de trabajo en Mongo es una `ClientSession` disfrazada de opaca.
 *
 * Una unidad de Postgres (`BD_MOTOR=postgres`) llega aquí solo si un
 * repositorio que sigue en Mongo (hoy, la fusión de productos) participa en
 * una transacción de Postgres. Escribir en Mongo fuera de esa transacción
 * dejaría la fusión a medias si algo falla después, así que se rechaza: lanza
 * dentro de la transacción de Postgres y esta se revierte entera. Se quita
 * cuando la fusión tenga versión Postgres.
 */
export function sesionDe(unidad?: UnidadDeTrabajo): ClientSession | undefined {
  if (esUnidadPg(unidad)) {
    throw new NotImplementedException(
      'Esta operación aún no está disponible con BD_MOTOR=postgres: escribe en Mongo y no puede ir en la misma transacción.',
    );
  }
  return unidad as unknown as ClientSession | undefined;
}

export function comoUnidad(session?: ClientSession): UnidadDeTrabajo | undefined {
  return session as unknown as UnidadDeTrabajo | undefined;
}
