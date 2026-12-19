import type { ProductionOrderStatus } from '../production.constants';
import type {
  CambiosOrdenProduccion,
  CierreOrden,
  CosteoOrden,
  NuevaOrdenProduccion,
  OrdenProduccionData,
  UltimaOrdenTerminada,
} from '../produccion';

export const ORDEN_PRODUCCION_REPOSITORY = Symbol('OrdenProduccionRepository');

/** Órdenes de producción de la empresa activa. */
export interface OrdenProduccionRepository {
  /** El número `number` es único. */
  crear(nueva: NuevaOrdenProduccion): Promise<OrdenProduccionData>;

  /** La más reciente primero. `sedeIds` `null` = todas. */
  listar(filtro: { sedeIds: readonly string[] | null; estado?: ProductionOrderStatus }): Promise<OrdenProduccionData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<OrdenProduccionData | null>;

  /** Las órdenes con alguno de esos números. */
  buscarPorNumeros(numeros: readonly string[]): Promise<OrdenProduccionData[]>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: CambiosOrdenProduccion): Promise<OrdenProduccionData | null>;

  /** Fija el estado y guarda. `null` si no existe. */
  cambiarEstado(id: string, estado: ProductionOrderStatus): Promise<OrdenProduccionData | null>;

  /**
   * RESERVA el cierre de forma atómica y condicionada al estado abierto
   * (borrador o en proceso): marca la orden terminada y fija lo producido y los
   * insumos consumidos. Devuelve la orden ya cerrada, o `null` si otra llamada
   * ya la cerró (no hay que volver a mover stock).
   */
  reservarCierre(id: string, cierre: CierreOrden): Promise<OrdenProduccionData | null>;

  /** Guarda el costeo real tras mover el stock. `null` si no existe. */
  registrarCosteo(id: string, costeo: CosteoOrden): Promise<OrdenProduccionData | null>;

  /** La última orden terminada (por `completedAt`) de cada uno de esos productos. */
  ultimasTerminadasPorProducto(productIds: readonly string[]): Promise<UltimaOrdenTerminada[]>;
}
