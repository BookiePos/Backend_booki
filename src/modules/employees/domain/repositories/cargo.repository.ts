import type { CambiosCargo, CargoData, NuevoCargo } from '../empleado';

export const CARGO_REPOSITORY = Symbol('CargoRepository');

/** Cargos / puestos de trabajo de la empresa activa. */
export interface CargoRepository {
  /** Por nombre; `incluirInactivos` los suma. */
  listar(incluirInactivos: boolean): Promise<CargoData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<CargoData | null>;

  /** @throws CargoDuplicadoError si el nombre ya existe. */
  crear(nuevo: NuevoCargo): Promise<CargoData>;

  /**
   * Aplica los cambios y guarda. `null` si no existe.
   * @throws CargoDuplicadoError si el nombre ya existe.
   */
  actualizar(id: string, cambios: CambiosCargo): Promise<CargoData | null>;

  eliminar(id: string): Promise<void>;
}
