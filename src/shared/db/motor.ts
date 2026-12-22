import type { ClassProvider, Type } from '@nestjs/common';

/**
 * Qué base atiende los repositorios durante la migración: `mongo` (hoy, por
 * defecto) o `postgres`. El corte es de toda la app a la vez (fase 5: los datos
 * se copian todos juntos), así que es UN interruptor global, `BD_MOTOR`.
 *
 * Un valor desconocido detiene el arranque: escribir mal `postgres` en Vercel
 * no debe dejar la app en Mongo creyendo que ya cortó.
 */
export type MotorDatos = 'mongo' | 'postgres';

export function motorDatos(env: NodeJS.ProcessEnv = process.env): MotorDatos {
  const valor = env.BD_MOTOR?.trim().toLowerCase();
  if (!valor || valor === 'mongo') return 'mongo';
  if (valor === 'postgres') return 'postgres';
  throw new Error(`BD_MOTOR="${env.BD_MOTOR}" no es válido: usa "mongo" o "postgres".`);
}

/**
 * Proveedor de un repositorio según el motor. Uso en el módulo:
 *
 *   providers: [repositorio(VENTA_REPOSITORY, VentaMongoRepository, VentaPgRepository)]
 *
 * Solo se instancia la clase elegida. Mientras un repositorio no tenga versión
 * Postgres, se deja `{ provide, useClass: XMongoRepository }` tal cual.
 */
export function repositorio<T>(
  token: symbol | string,
  mongo: Type<T>,
  postgres: Type<T>,
  env: NodeJS.ProcessEnv = process.env,
): ClassProvider<T> {
  return { provide: token, useClass: motorDatos(env) === 'postgres' ? postgres : mongo };
}
