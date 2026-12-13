import type { MetadatosImpuesto, NuevaTarifaImpuesto, TarifaImpuesto } from '../tax-rate';

export const TARIFA_IMPUESTO_REPOSITORY = Symbol('TarifaImpuestoRepository');

/**
 * Vigencias de impuestos de la empresa activa. `code + effectiveFrom` es único:
 * cambiar una tarifa abre una vigencia nueva y conserva el histórico.
 */
export interface TarifaImpuestoRepository {
  /** Códigos de las vigencias sembradas por el sistema. */
  codigosDeSistema(): Promise<string[]>;

  /**
   * Inserta las vigencias de siembra. Si dos peticiones siembran a la vez, el
   * choque con el índice único `code + effectiveFrom` se ignora.
   */
  insertarSemillas(filas: NuevaTarifaImpuesto[]): Promise<void>;

  /** Todas las vigencias, por código y vigencia descendente. */
  listar(): Promise<TarifaImpuesto[]>;

  /** La vigencia de `code` con mayor `effectiveFrom <= hasta`, o `null`. */
  buscarVigente(code: string, hasta: string): Promise<TarifaImpuesto | null>;

  existeCodigo(code: string): Promise<boolean>;

  existeVigencia(code: string, fecha: string): Promise<boolean>;

  /** La vigencia más reciente del código. */
  ultimaVersion(code: string): Promise<TarifaImpuesto | null>;

  crear(tarifa: NuevaTarifaImpuesto): Promise<void>;

  /** Cambia nombre/activo en TODAS las vigencias del código. Devuelve cuántas encontró. */
  actualizarMetadatos(code: string, cambios: MetadatosImpuesto): Promise<number>;
}
