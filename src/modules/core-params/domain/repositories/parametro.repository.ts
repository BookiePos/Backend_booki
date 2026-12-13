import type { NuevaVersionParametro, ParametroVersion } from '../parameter';

export const PARAMETRO_REPOSITORY = Symbol('ParametroRepository');

/**
 * Versiones de parámetros de la empresa activa. El histórico es inmutable:
 * solo se agregan versiones, nunca se editan ni se borran.
 */
export interface ParametroRepository {
  /**
   * Descarta (una vez, tolerante) el índice único viejo `key + effectiveFrom`,
   * que impediría crear overrides por sede. Idempotente.
   */
  descartarIndiceLegado(): Promise<void>;

  /** Claves de las versiones sembradas por el sistema. */
  clavesDeSistema(): Promise<string[]>;

  /** Inserta las versiones de siembra (todas globales). */
  insertarSemillas(filas: NuevaVersionParametro[]): Promise<void>;

  /** Versiones globales (sin sede), por clave y vigencia descendente. */
  listarGlobales(): Promise<ParametroVersion[]>;

  /**
   * La versión de `key` con mayor `effectiveFrom <= hasta` en ese ámbito:
   * `sedeId` null = global, con id = override de esa sede.
   */
  buscarVigente(key: string, hasta: string, sedeId: string | null): Promise<ParametroVersion | null>;

  existeClave(key: string): Promise<boolean>;

  /** ¿Ya hay una vigencia de `key` que arranca exactamente en `fecha`? */
  existeVigencia(key: string, fecha: string): Promise<boolean>;

  /** La versión más reciente de la clave (la de mayor `effectiveFrom`). */
  ultimaVersion(key: string): Promise<ParametroVersion | null>;

  crear(version: NuevaVersionParametro): Promise<void>;
}
