import type { FiltroNovedades, NovedadData, NuevaNovedad } from '../nomina';

export const NOVEDAD_NOMINA_REPOSITORY = Symbol('NovedadNominaRepository');

/** Vacaciones, incapacidades y licencias de los empleados. */
export interface NovedadNominaRepository {
  crear(nueva: NuevaNovedad): Promise<NovedadData>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<NovedadData | null>;

  /** La más reciente primero, hasta 200. */
  listar(filtro: FiltroNovedades): Promise<NovedadData[]>;

  /** Las activas de esos empleados que tocan [desde, hasta]. */
  listarActivasQueTocan(employeeIds: readonly string[], desde: string, hasta: string): Promise<NovedadData[]>;

  /** Las vacaciones activas del empleado que empiezan entre `desde` y `hasta`. */
  listarVacaciones(employeeId: string, desde: string, hasta: string): Promise<NovedadData[]>;

  /** Una novedad activa del empleado que se cruce con [desde, hasta], si la hay. */
  buscarCruce(employeeId: string, desde: string, hasta: string): Promise<NovedadData | null>;

  /** Las activas del empleado que se cruzan con [desde, hasta], salvo la indicada. */
  listarCruzadasSalvo(id: string, employeeId: string, desde: string, hasta: string): Promise<NovedadData[]>;

  eliminar(id: string): Promise<void>;

  /** Anula una novedad activa (atómico). `null` si ya no estaba activa. */
  anular(id: string, anuladaPor: string | undefined): Promise<NovedadData | null>;
}
