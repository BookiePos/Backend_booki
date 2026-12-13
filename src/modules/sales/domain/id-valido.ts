/**
 * ¿Tiene `id` la forma de un id de este sistema? Hoy son 24 hex (ObjectId);
 * al migrar a Postgres cambia aquí y en ningún otro sitio. No comprueba que
 * exista, solo que valga la pena preguntarle a la base.
 */
export function esIdValido(id: string): boolean {
  return /^[0-9a-fA-F]{24}$/.test(id);
}
