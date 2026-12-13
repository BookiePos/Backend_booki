import type { ReclamoOfflineData } from '../offline-registros';

export const RECLAMO_OFFLINE_REPOSITORY = Symbol('ReclamoOfflineRepository');

export type NuevoReclamoOffline = Pick<
  ReclamoOfflineData,
  'id' | 'sedeId' | 'saleNumber' | 'reservationId' | 'userId'
>;

/**
 * Candado de idempotencia de las ventas offline: uno por UUID y uno por
 * número de consecutivo por sede (índice único), tomados ANTES de tocar el
 * inventario.
 */
export interface ReclamoOfflineRepository {
  /**
   * Toma el candado en estado `processing`.
   * @throws ClaveDuplicadaError con `candado_offline_numero` si otra venta ya
   * usó ese consecutivo, o `candado_offline_uuid` si el UUID ya estaba tomado.
   */
  tomar(datos: NuevoReclamoOffline): Promise<void>;

  buscarPorId(id: string): Promise<ReclamoOfflineData | null>;

  /** Los candados `done` de esas reservas. */
  listarHechosDeReservas(reservaIds: readonly string[]): Promise<ReclamoOfflineData[]>;

  /** Lo deja `done` apuntando a la venta. */
  marcarHecho(id: string, ventaId: string): Promise<void>;

  /** Suelta el candado solo si sigue en `processing`. */
  soltarEnProceso(id: string): Promise<void>;

  eliminar(id: string): Promise<void>;
}
