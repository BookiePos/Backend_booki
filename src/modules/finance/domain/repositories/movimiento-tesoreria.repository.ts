import type {
  MovimientoParaSaldo,
  MovimientoTesoreriaData,
  NuevoMovimientoTesoreria,
} from '../finanzas';
import type { MovementSource } from '../finance.constants';

export const MOVIMIENTO_TESORERIA_REPOSITORY = Symbol('MovimientoTesoreriaRepository');

/** Movimientos de las cuentas de tesorería de la empresa activa. */
export interface MovimientoTesoreriaRepository {
  /** El más reciente primero. `desde`/`hasta` (YYYY-MM-DD) son inclusivos. */
  listarDeCuenta(
    cuentaId: string,
    rango: { desde?: string; hasta?: string },
  ): Promise<MovimientoTesoreriaData[]>;

  /** Sentido, monto y conciliación de todos los movimientos de la cuenta (para saldos y cuadres). */
  resumenDeCuenta(cuentaId: string): Promise<MovimientoParaSaldo[]>;

  /**
   * Crea el movimiento. Un solo movimiento automático por operación origen
   * (índice único parcial): hace idempotente el auto-posteo.
   * @throws RegistroDuplicadoError si el origen ya tenía su movimiento automático.
   */
  crear(nuevo: NuevoMovimientoTesoreria): Promise<MovimientoTesoreriaData>;

  /**
   * Fija de forma autoritativa el set de conciliados de la cuenta: los `ids`
   * quedan conciliados y el resto de sus movimientos, sin conciliar.
   */
  fijarConciliados(cuentaId: string, ids: readonly string[]): Promise<void>;

  /**
   * Borra los movimientos automáticos de esos orígenes. Con `conDerivados` borra
   * también los `<origen>:<canal>` que deja una venta con canales digitales.
   */
  eliminarAutomaticos(
    tipoOrigen: MovementSource,
    origenIds: readonly string[],
    opciones: { conDerivados: boolean },
  ): Promise<void>;
}
