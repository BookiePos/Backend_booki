import type {
  EstadoVencimiento,
  FiltroSede,
  LoteData,
  NuevoLote,
  ResumenLotes,
} from '../existencias';
import type { UnidadDeTrabajo } from './unidad-de-trabajo';

export const LOTE_REPOSITORY = Symbol('LoteRepository');

/** Lotes de producto por sede. */
export interface LoteRepository {
  crear(datos: NuevoLote, unidad?: UnidadDeTrabajo): Promise<LoteData>;

  buscarPorIds(ids: string[]): Promise<LoteData[]>;

  /**
   * Lotes cuyo código contiene ese texto LITERAL (sin distinguir mayúsculas),
   * los recibidos más recientemente primero, hasta `tope`. `sedeIds` `null` =
   * sin restricción de sede.
   */
  buscarPorCodigo(textoLiteral: string, sedeIds: readonly string[] | null, tope: number): Promise<LoteData[]>;

  /** Los lotes de ese producto con ese código exacto (el terminado que entró al cerrar una orden). */
  buscarDeProductoPorCodigo(productoId: string, lotCode: string): Promise<LoteData[]>;

  /**
   * Suma `qty` (a la cantidad y a la inicial) al lote que ya exista con ese
   * código y vencimiento. `null` si no hay.
   */
  sumarAExistente(
    clave: { productoId: string; sedeId: string; lotCode: string; expiresAt: Date | null },
    qty: number,
    unidad?: UnidadDeTrabajo,
  ): Promise<LoteData | null>;

  /** Un lote concreto de ese producto y sede. */
  buscarDeProductoEnSede(
    id: string,
    productoId: string,
    sedeId: string,
    unidad?: UnidadDeTrabajo,
  ): Promise<LoteData | null>;

  /** Lotes con cantidad de ese producto en esa sede, sin orden garantizado. */
  listarAbiertos(productoId: string, sedeId: string, unidad?: UnidadDeTrabajo): Promise<LoteData[]>;

  /** Fija la cantidad restante del lote (tras tomar de él lo que se consumió). */
  fijarCantidad(id: string, qty: number, unidad?: UnidadDeTrabajo): Promise<void>;

  /** Devuelve `qty` al lote (anulación de una venta). */
  devolver(id: string, qty: number, unidad?: UnidadDeTrabajo): Promise<void>;

  /** Lotes con cantidad, de un producto, sin orden garantizado. */
  listarVigentes(filtro: FiltroSede & { productoId: string }): Promise<LoteData[]>;

  /** Lotes con cantidad filtrados por vencimiento; tope de filas incluido. */
  listarPorEstado(filtro: FiltroSede & {
    productoId?: string;
    estado?: EstadoVencimiento;
    ahora: Date;
    limite: Date;
    tope: number;
  }): Promise<LoteData[]>;

  /** Lotes con cantidad que vencen a más tardar en `limite`, el que primero vence primero. */
  listarQueVencenAntesDe(filtro: FiltroSede & { limite: Date }): Promise<LoteData[]>;

  resumenPorProductoYSede(filtro: FiltroSede): Promise<ResumenLotes[]>;

  /** Pasa los lotes de un producto a otro; devuelve cuántos movió. */
  reasignarProducto(origenId: string, destinoId: string, unidad?: UnidadDeTrabajo): Promise<number>;

  eliminarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<void>;
}
