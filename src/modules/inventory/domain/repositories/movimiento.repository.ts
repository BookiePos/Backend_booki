import type {
  FiltroSede,
  MovimientoData,
  NuevoMovimiento,
  ResumenMuestra,
} from '../existencias';
import type { UnidadDeTrabajo } from './unidad-de-trabajo';

export const MOVIMIENTO_REPOSITORY = Symbol('MovimientoRepository');

/** Kardex: registro inmutable de cada movimiento de inventario. */
export interface MovimientoRepository {
  /** Escribe las líneas, en el orden dado si `ordenado`. */
  registrar(
    lineas: NuevoMovimiento[],
    opciones?: { unidad?: UnidadDeTrabajo; ordenado?: boolean },
  ): Promise<MovimientoData[]>;

  /** Lo sembrado y las bajas de la muestra de la plantilla; `null` si no hay movimientos. */
  resumenDeMuestra(
    productoId: string,
    sedeId: string,
    unidad?: UnidadDeTrabajo,
  ): Promise<ResumenMuestra | null>;

  /** Hay movimientos de ese producto que no son muestra ni venta (historia real). */
  /** Las notas de los movimientos `production_out` que sacaron stock de ese lote. */
  notasDeSalidasDeProduccion(loteId: string): Promise<(string | undefined)[]>;

  tieneHistoriaReal(productoId: string): Promise<boolean>;

  /** Kardex paginado, el más reciente primero. */
  listarPaginado(
    filtro: FiltroSede & { productoId?: string; type?: string },
    pagina: number,
    limite: number,
  ): Promise<{ total: number; rows: MovimientoData[] }>;

  /** Movimientos de merma, el más reciente primero, hasta `tope`. */
  listarMermas(
    filtro: FiltroSede & { desde?: Date; hasta?: Date; tope: number },
  ): Promise<MovimientoData[]>;

  eliminarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<void>;
}
