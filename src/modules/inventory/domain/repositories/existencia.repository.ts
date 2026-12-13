import type { ExistenciaData, FiltroSede } from '../existencias';
import type { UnidadDeTrabajo } from './unidad-de-trabajo';

export const EXISTENCIA_REPOSITORY = Symbol('ExistenciaRepository');

/**
 * Existencia consolidada por producto y sede. Los movimientos de cantidad son
 * atómicos en la base (`$inc`) y los descuentos llevan su condición dentro de
 * la misma operación: no se leen, se calculan y se escriben.
 */
export interface ExistenciaRepository {
  buscar(productoId: string, sedeId: string, unidad?: UnidadDeTrabajo): Promise<ExistenciaData | null>;

  existe(productoId: string, sedeId: string): Promise<boolean>;

  /** Suma `qty` (puede ser negativa), creando la fila si no existe. Devuelve el resultado. */
  sumar(productoId: string, sedeId: string, qty: number, unidad?: UnidadDeTrabajo): Promise<ExistenciaData>;

  /**
   * Descuenta `qty` SOLO si la existencia la cubre, en una sola operación
   * (protege también frente a ventas concurrentes). `null` si no alcanza.
   */
  descontarSiHay(
    productoId: string,
    sedeId: string,
    qty: number,
    unidad?: UnidadDeTrabajo,
  ): Promise<ExistenciaData | null>;

  crear(productoId: string, sedeId: string, qty: number, unidad?: UnidadDeTrabajo): Promise<ExistenciaData>;

  /** Existencias por fecha de cambio, la más reciente primero. */
  listar(filtro: FiltroSede): Promise<ExistenciaData[]>;

  listarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<ExistenciaData[]>;

  ponerEnCero(id: string, unidad?: UnidadDeTrabajo): Promise<void>;

  eliminarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<void>;

  /** Total por producto (sumando sedes), en una sola consulta. */
  sumarPorProducto(productoIds: string[], filtro: FiltroSede): Promise<Map<string, number>>;
}
