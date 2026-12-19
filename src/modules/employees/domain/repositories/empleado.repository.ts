import type { CambiosEmpleado, EmpleadoData, EmpleadoResumen } from '../empleado';

export const EMPLEADO_REPOSITORY = Symbol('EmpleadoRepository');

/** Empleados (expediente de RRHH) de la empresa activa. */
export interface EmpleadoRepository {
  /**
   * Por apellido y nombre. `sedeIds` limita a esas sedes (los sin sede quedan
   * fuera); `null` = todos.
   */
  listar(sedeIds: readonly string[] | null): Promise<EmpleadoData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<EmpleadoData | null>;

  /** Varios por id (los inválidos se ignoran). */
  buscarPorIds(ids: readonly string[]): Promise<EmpleadoData[]>;

  /** Activos, solo lo necesario para un selector, por nombre. */
  listarActivosResumen(): Promise<EmpleadoResumen[]>;

  /** Los activos de una sede, por apellido y nombre (la asistencia los lista). */
  listarActivosDeSede(sedeId: string): Promise<EmpleadoData[]>;

  /** @throws EmpleadoDuplicadoError si el documento ya existe. */
  crear(cambios: CambiosEmpleado): Promise<EmpleadoData>;

  /**
   * Aplica los cambios y guarda (con validación). `null` si no existe.
   * @throws EmpleadoDuplicadoError si el documento choca con otro empleado.
   */
  actualizar(id: string, cambios: CambiosEmpleado): Promise<EmpleadoData | null>;

  eliminar(id: string): Promise<void>;
}
