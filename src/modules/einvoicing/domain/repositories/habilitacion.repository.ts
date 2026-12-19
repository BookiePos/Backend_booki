import type { SetHabilitacion } from '../habilitacion/set-habilitacion-factura';
import type { SetHabilitacionNe } from '../nomina/set-habilitacion';

export const HABILITACION_FACTURA_REPOSITORY = Symbol('HabilitacionFacturaRepository');
export const HABILITACION_NOMINA_REPOSITORY = Symbol('HabilitacionNominaRepository');

/** El set de pruebas de un emisor (factura/POS por clase, o nómina) como objeto plano. */
export interface FilaHabilitacion<C> {
  id: string;
  /** Alias legado de `id`. */
  _id: string;
  emisorId: string;
  sedeId: string;
  /** Solo factura: 'fe' o 'pos'. */
  clase?: string;
  conjunto: C;
  bloqueo?: string;
  bloqueoHasta?: Date;
  updatedAt?: Date;
}

/**
 * Sets de habilitación de la empresa activa. El bloqueo de cada corrida se toma
 * con una sola escritura condicionada (libre o vencido): un solo ganador.
 */
export interface HabilitacionRepository<C> {
  /** El set del emisor (y de la clase, en factura). */
  buscar(emisorId: string, clase?: string): Promise<FilaHabilitacion<C> | null>;

  /** Crea el set. Un choque del índice único (otro lo creó a la vez) se relanza tal cual. */
  crear(fila: { emisorId: string; sedeId: string; clase?: string; conjunto: C }): Promise<FilaHabilitacion<C>>;

  /** Toma el bloqueo si está libre o vencido. Devuelve la fila ya bloqueada, o `null`. */
  tomarBloqueo(id: string, bloqueo: string, hasta: Date): Promise<FilaHabilitacion<C> | null>;

  /** Guarda el avance, solo si el bloqueo sigue siendo ese. */
  guardarConjunto(id: string, bloqueo: string, conjunto: C): Promise<void>;

  /** Guarda el avance y suelta el bloqueo, solo si sigue siendo ese. */
  soltar(id: string, bloqueo: string, conjunto: C): Promise<void>;

  /** Todos los sets, el actualizado hace más tiempo primero. */
  listarPorActualizacion(): Promise<FilaHabilitacion<C>[]>;
}

export type HabilitacionFacturaRepository = HabilitacionRepository<SetHabilitacion>;
export type HabilitacionNominaRepository = HabilitacionRepository<SetHabilitacionNe>;
