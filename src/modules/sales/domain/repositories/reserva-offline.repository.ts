import type { ReservaOfflineData } from '../offline-registros';

export const RESERVA_OFFLINE_REPOSITORY = Symbol('ReservaOfflineRepository');

export type NuevaReservaOffline = Pick<
  ReservaOfflineData,
  'sedeId' | 'cajaSessionId' | 'userId' | 'userEmail' | 'deviceId' | 'prefix' | 'from' | 'to'
>;

/** Bloques de consecutivos `FVC-` entregados a los terminales. */
export interface ReservaOfflineRepository {
  crear(datos: NuevaReservaOffline): Promise<ReservaOfflineData>;

  /** La reserva de esa sede con ese id; `null` si no es de la sede. */
  buscar(id: string, sedeId: string): Promise<ReservaOfflineData | null>;

  /** Las más recientes de la sede, hasta `limite`. */
  listarDeSede(sedeId: string, limite: number): Promise<ReservaOfflineData[]>;
}
