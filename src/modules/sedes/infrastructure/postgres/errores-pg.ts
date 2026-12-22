/** Código de Postgres para violación de índice único (el `E11000` de Mongo). */
const UNIQUE_VIOLATION = '23505';

/**
 * ¿Es un duplicado de índice único? Drizzle envuelve el error del driver: el
 * código real puede venir en `cause`.
 */
export function esLlaveDuplicada(err: unknown): boolean {
  let actual: unknown = err;
  for (let i = 0; i < 3 && actual && typeof actual === 'object'; i++) {
    if ((actual as { code?: unknown }).code === UNIQUE_VIOLATION) return true;
    actual = (actual as { cause?: unknown }).cause;
  }
  return false;
}
