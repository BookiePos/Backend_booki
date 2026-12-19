import type { LiquidacionData, NuevaLiquidacion } from '../nomina';

export const LIQUIDACION_REPOSITORY = Symbol('LiquidacionRepository');

/** Liquidaciones de retiro guardadas, aprobadas o anuladas. */
export interface LiquidacionRepository {
  crear(nueva: NuevaLiquidacion): Promise<LiquidacionData>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<LiquidacionData | null>;

  /** La más reciente primero, hasta 100. `employeeIds` limita a esos empleados. */
  listar(filtro: { employeeIds?: readonly string[] }): Promise<LiquidacionData[]>;

  /** La liquidación aprobada del empleado, si la hay. */
  buscarAprobadaDe(employeeId: string): Promise<LiquidacionData | null>;

  /** La aprobada del empleado cuyo retiro cae entre `desde` y `hasta` (YYYY-MM-DD), completa. */
  buscarAprobadaConRetiroEntre(employeeId: string, desde: string, hasta: string): Promise<LiquidacionData | null>;

  /** Las borrador o aprobadas cuyo retiro cae entre `desde` y `hasta` (YYYY-MM-DD). */
  listarVigentesDelRetiro(desde: string, hasta: string): Promise<LiquidacionData[]>;

  /**
   * Pasa de borrador a aprobada (atómico) con el medio y la fecha del pago.
   * `null` si ya no era borrador.
   * @throws LiquidacionAprobadaDuplicadaError si el empleado ya tiene una aprobada.
   */
  aprobar(
    id: string,
    pago: { medio: string; fecha: string },
    aprobadaPor: string | undefined,
  ): Promise<LiquidacionData | null>;

  /** Anula (atómico) si no estaba anulada. `null` si ya lo estaba. */
  anular(id: string, anuladaPor: string | undefined): Promise<LiquidacionData | null>;
}
