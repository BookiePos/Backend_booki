/** Primera fila de un `insert … returning`: si no hay, la inserción no ocurrió. */
export function filaInsertada<T>(filas: T[]): T {
  const fila = filas[0];
  if (fila === undefined)
    throw new Error("La inserción en Postgres no devolvió la fila creada.");
  return fila;
}
