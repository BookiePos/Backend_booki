import type { ClientSession } from 'mongoose';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';

/**
 * La unidad de trabajo en Mongo es una `ClientSession` disfrazada de opaca.
 *
 * Con `BD_MOTOR=postgres` todos los repositorios del inventario (también la
 * fusión de productos) son de Postgres y la unidad es la `tx` de Postgres
 * (`unidad-pg.ts`): estos repositorios Mongo no se instancian. El interruptor es
 * global, así que no hay forma de que uno reciba la unidad del otro motor.
 */
export function sesionDe(unidad?: UnidadDeTrabajo): ClientSession | undefined {
  return unidad as unknown as ClientSession | undefined;
}

export function comoUnidad(session?: ClientSession): UnidadDeTrabajo | undefined {
  return session as unknown as UnidadDeTrabajo | undefined;
}
