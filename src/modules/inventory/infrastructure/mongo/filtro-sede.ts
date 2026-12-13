import { Types } from 'mongoose';
import type { FiltroSede } from '../../domain/existencias';

/**
 * Match por sede: una sede concreta, o `{ $in }` con las sedes permitidas del
 * usuario (aislamiento), o nada si no hay restricción.
 */
export function sedeMatch(filtro: FiltroSede): Record<string, unknown> | null {
  if (filtro.sedeId) return { sedeId: new Types.ObjectId(filtro.sedeId) };
  if (filtro.restringirA) {
    return { sedeId: { $in: filtro.restringirA.map((id) => new Types.ObjectId(id)) } };
  }
  return null;
}
