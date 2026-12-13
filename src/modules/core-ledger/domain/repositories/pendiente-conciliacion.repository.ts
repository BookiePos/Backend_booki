import type { PendienteConciliacion } from '../asiento';
import type { FalloDelLibro, OperacionConciliacion } from '../conciliacion';

export const PENDIENTE_CONCILIACION_REPOSITORY = Symbol('PendienteConciliacionRepository');

/** Asientos que el posteo automático no pudo escribir o reversar. */
export interface PendienteConciliacionRepository {
  /**
   * Anota el fallo: uno solo abierto por (origen, operación); un fallo repetido
   * suma intentos en la misma fila.
   */
  anotarFallo(fallo: FalloDelLibro, cuando: Date): Promise<void>;

  contarAbiertos(): Promise<number>;

  /** Abiertos, el último fallo primero, hasta `limit`. */
  listarAbiertos(limit: number): Promise<PendienteConciliacion[]>;

  /** Una página de abiertos por id ascendente, a partir de `despuesDeId` (exclusivo). */
  paginaDeAbiertos(despuesDeId: string | null, tamano: number): Promise<PendienteConciliacion[]>;

  /** Cierra los abiertos de ese origen y operación. */
  resolver(sourceType: string, sourceId: string, operacion: OperacionConciliacion, cuando: Date): Promise<void>;
}
