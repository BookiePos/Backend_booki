/**
 * Proyección de un objeto plano a las claves que Mongo devolvía con `.select(...)`:
 * `id` y `_id` siempre (Mongo siempre trae `_id`) y solo las claves pedidas que existan.
 */
export function proyectar<T extends object>(plano: object, claves: readonly string[]): T {
  const origen = plano as Record<string, unknown>;
  const salida: Record<string, unknown> = { id: origen.id, _id: origen._id };
  for (const k of claves) if (k in origen) salida[k] = origen[k];
  return salida as T;
}
