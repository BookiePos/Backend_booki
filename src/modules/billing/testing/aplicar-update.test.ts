/**
 * Aplica a un objeto de prueba el `update` ($set / $unset) que el repositorio
 * de Mongo manda en un `updateOne`: así las pruebas del servicio ven el estado
 * que habría quedado en la base sin levantar Mongo.
 */
export function aplicarUpdate(
  objetivo: Record<string, unknown>,
  update: { $set?: Record<string, unknown>; $unset?: Record<string, unknown> },
): void {
  Object.assign(objetivo, update.$set ?? {});
  for (const campo of Object.keys(update.$unset ?? {})) delete objetivo[campo];
}
