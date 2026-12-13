import type { MovimientoCaja, NuevoMovimientoCaja } from '../caja';

export const MOVIMIENTO_CAJA_REPOSITORY = Symbol('MovimientoCajaRepository');

/** Movimientos manuales de efectivo de la empresa activa. */
export interface MovimientoCajaRepository {
  registrar(movimiento: NuevoMovimientoCaja): Promise<MovimientoCaja>;

  /** Los del turno, el más reciente primero. */
  listarDeSesion(sesionId: string): Promise<MovimientoCaja[]>;
}
