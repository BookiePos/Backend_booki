import type { PurchaseOrderStatus } from '../purchasing.constants';
import type {
  CambiosOrdenCompra,
  NuevaOrdenCompra,
  OrdenCompraData,
  RecepcionData,
} from '../compras';

export const ORDEN_COMPRA_REPOSITORY = Symbol('OrdenCompraRepository');

/** Órdenes de compra de la empresa activa. */
export interface OrdenCompraRepository {
  /** Un id nuevo para una recepción: es el sourceId de su asiento, único aunque dos recepciones corran a la vez. */
  nuevoIdRecepcion(): string;

  /** El número `number` es único. */
  crear(nueva: NuevaOrdenCompra): Promise<OrdenCompraData>;

  /** La más reciente primero. `sedeIds` `null` = todas. */
  listar(filtro: { sedeIds: readonly string[] | null; estado?: PurchaseOrderStatus }): Promise<OrdenCompraData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<OrdenCompraData | null>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: CambiosOrdenCompra): Promise<OrdenCompraData | null>;

  /** Fija el estado y guarda. `null` si no existe. */
  cambiarEstado(id: string, estado: PurchaseOrderStatus): Promise<OrdenCompraData | null>;

  /**
   * Reserva ATÓMICA del avance de un renglón: suma `qty` a su `qtyReceived`
   * solo si el avance actual es `<= tope` (lo máximo que admite sin pasarse de
   * lo pedido). Devuelve la orden ya actualizada, o `null` si no casó (otro
   * proceso o un reintento ya lo recibió).
   */
  reservarAvance(id: string, lineIndex: number, qty: number, tope: number): Promise<OrdenCompraData | null>;

  /** Deshace una reserva cuando la entrada al inventario falló. */
  devolverAvance(id: string, lineIndex: number, qty: number): Promise<void>;

  /**
   * AGREGA la recepción (`$push`) y fija el estado. Reescribir la lista
   * borraría la de una recepción concurrente; tampoco toca `lines`.
   */
  registrarRecepcion(id: string, recepcion: RecepcionData, estado: PurchaseOrderStatus): Promise<void>;
}
