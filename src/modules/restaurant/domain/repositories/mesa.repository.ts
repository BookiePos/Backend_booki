import type { TableStatus } from '../restaurant.constants';
import type { CambiosMesa, MesaData, NuevaMesa } from '../restaurante';

export const MESA_REPOSITORY = Symbol('MesaRepository');

/** Mesas de la empresa activa. */
export interface MesaRepository {
  /** Por zona y nombre. `sedeIds` `null` = todas. */
  listar(sedeIds: readonly string[] | null): Promise<MesaData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<MesaData | null>;

  crear(nueva: NuevaMesa): Promise<MesaData>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: CambiosMesa): Promise<MesaData | null>;

  eliminar(id: string): Promise<void>;

  /** La mesa pasa a ocupada con esa comanda. */
  ocupar(id: string, comandaId: string): Promise<void>;

  /** Cambia el estado físico (p. ej. `bill_requested`) sin tocar la comanda. */
  cambiarEstado(id: string, estado: TableStatus): Promise<void>;

  /** La mesa queda libre y sin comanda. */
  liberar(id: string): Promise<void>;
}
