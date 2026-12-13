import type { ConciliacionPagoData, NuevaConciliacionPago } from '../finanzas';

export const CONCILIACION_PAGO_REPOSITORY = Symbol('ConciliacionPagoRepository');

/** Conciliaciones de pagos digitales (cobrado por canal y día contra el extracto). */
export interface ConciliacionPagoRepository {
  /** Las de la sede en el rango [desde, hasta] (YYYY-MM-DD, inclusive). */
  listarDelRango(sedeId: string, desde: string, hasta: string): Promise<ConciliacionPagoData[]>;

  /** Solo `date` y `key` de las del rango: lo que ya está conciliado. */
  listarClaves(sedeId: string, desde: string, hasta: string): Promise<{ date: string; key: string }[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<ConciliacionPagoData | null>;

  /**
   * Una conciliación por sede, día y canal (índice único): un reintento no
   * duplica el asiento.
   * @throws RegistroDuplicadoError si ya estaba conciliado.
   */
  crear(nueva: NuevaConciliacionPago): Promise<ConciliacionPagoData>;

  eliminar(id: string): Promise<void>;
}
