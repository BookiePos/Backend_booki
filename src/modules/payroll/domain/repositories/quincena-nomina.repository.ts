import type { NuevaQuincena, QuincenaData } from '../nomina';

export const QUINCENA_NOMINA_REPOSITORY = Symbol('QuincenaNominaRepository');

/** Pagos de la primera quincena del mes. */
export interface QuincenaNominaRepository {
  /**
   * @throws QuincenaDuplicadaError si alguno de los trabajadores ya tiene su
   * primera quincena pagada ese mes.
   */
  crear(nueva: NuevaQuincena): Promise<QuincenaData>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<QuincenaData | null>;

  /** Las pagadas de ese periodo que incluyen a alguno de esos empleados. */
  listarPagadasConEmpleados(period: string, employeeIds: readonly string[]): Promise<QuincenaData[]>;

  /** Las pagadas de ese periodo que incluyen a ese empleado, completas (con el pago). */
  listarPagadasDeEmpleado(period: string, employeeId: string): Promise<QuincenaData[]>;

  /** Todas las pagadas de ese periodo. */
  listarPagadasDelPeriodo(period: string): Promise<QuincenaData[]>;

  /** La más reciente primero, hasta 50. `sedeIds` limita a los pagos por sede de esas sedes. */
  listar(filtro: { period?: string; sedeIds?: readonly string[] | null }): Promise<QuincenaData[]>;

  eliminar(id: string): Promise<void>;

  /** Marca el pago como anulado. `null` si no existe. */
  anular(id: string, anulacion: { anuladaPor?: string; anuladaEn: Date; motivoAnulacion?: string }): Promise<QuincenaData | null>;

  /** Deshace la anulación: vuelve a pagada y quita sus huellas. `null` si no existe. */
  restaurar(id: string): Promise<QuincenaData | null>;
}
