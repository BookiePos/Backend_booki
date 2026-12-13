import type { VentaDelTurno } from '../caja';

export const VENTAS_DEL_TURNO_REPOSITORY = Symbol('VentasDelTurnoRepository');

/**
 * Lo que caja lee de ventas y cuentas abiertas para el arqueo. Solo lectura:
 * esas colecciones son de `sales`, y esta puerta es la única entrada de caja a
 * ellas hasta que ventas tenga la suya.
 */
export interface VentasDelTurnoRepository {
  /** Ventas completadas del turno, con lo que hace falta para el efectivo. */
  completadas(sesionId: string): Promise<VentaDelTurno[]>;

  /** Cuentas (órdenes) abiertas sin liquidar en la sede. */
  contarCuentasAbiertas(sedeId: string): Promise<number>;
}
