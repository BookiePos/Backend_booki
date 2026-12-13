import type { ConflictoOfflineData } from '../offline-registros';

export const CONFLICTO_OFFLINE_REPOSITORY = Symbol('ConflictoOfflineRepository');

export type DatosConflictoOffline = Pick<
  ConflictoOfflineData,
  | 'sedeId'
  | 'saleNumber'
  | 'reason'
  | 'message'
  | 'userId'
  | 'userEmail'
  | 'soldAt'
  | 'expectedGrandTotal'
  | 'payload'
>;

/** Bandeja de ventas cobradas sin red que no se pudieron registrar. */
export interface ConflictoOfflineRepository {
  buscarPorId(id: string): Promise<ConflictoOfflineData | null>;

  /** El conflicto en estado `abierto`, si lo hay. */
  buscarAbierto(id: string): Promise<ConflictoOfflineData | null>;

  /** Abiertos de la sede, el más recién tocado primero, hasta `limite`. */
  listarAbiertos(sedeId: string, limite: number): Promise<ConflictoOfflineData[]>;

  /** Crea o reescribe el conflicto del UUID y lo deja `abierto`. */
  guardarAbierto(id: string, datos: DatosConflictoOffline): Promise<void>;

  /** Lo deja `resuelto` con la venta que lo resolvió. */
  resolver(id: string, ventaId: string, userId: string, en: Date): Promise<void>;
}
