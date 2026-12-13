/**
 * Unidad de trabajo opaca: lo que une varias escrituras en una sola
 * transacción. El dominio no sabe qué hay dentro (en Mongo, una
 * `ClientSession`; en Postgres, una transacción del cliente): solo la recibe
 * de `TransaccionInventario.ejecutar` y la pasa a los repositorios.
 */
export interface UnidadDeTrabajo {
  readonly __unidadDeTrabajo: unique symbol;
}

export const TRANSACCION_INVENTARIO = Symbol('TransaccionInventario');

/**
 * Ejecuta `fn` de forma atómica: o se aplican todas las escrituras que haga
 * con la unidad recibida, o ninguna. Donde el motor no soporta transacciones
 * (un Mongo local sin replica set) corre `fn` con `undefined` y las escrituras
 * van sueltas, como siempre se hizo en desarrollo.
 */
export interface TransaccionInventario {
  ejecutar<T>(fn: (unidad?: UnidadDeTrabajo) => Promise<T>): Promise<T>;
}
