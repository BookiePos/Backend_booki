import type { FiltroPagosPrestaciones, NuevoPagoPrestacion, PagoPrestacionData } from '../nomina';
import type { TipoPrestacion } from '../pago-prestacion';

export const PAGO_PRESTACION_REPOSITORY = Symbol('PagoPrestacionRepository');

/** Pagos de prima, cesantías e intereses fuera del retiro. */
export interface PagoPrestacionRepository {
  /**
   * @throws PagoPrestacionDuplicadoError si ya hay un pago vivo de ese trabajador, prestación y tramo.
   */
  crear(nuevo: NuevoPagoPrestacion): Promise<PagoPrestacionData>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<PagoPrestacionData | null>;

  /** El pago registrado (vivo) de ese trabajador, prestación y tramo exacto. */
  buscarVivo(employeeId: string, tipo: TipoPrestacion, desde: string, hasta: string): Promise<PagoPrestacionData | null>;

  /** Un pago registrado de ese trabajador y prestación cuyo tramo se cruza con [desde, hasta]. */
  buscarCruzado(employeeId: string, tipo: TipoPrestacion, desde: string, hasta: string): Promise<PagoPrestacionData | null>;

  /** Los registrados (vivos) con fecha de pago entre `desde` y `hasta` (YYYY-MM-DD), sin tope. */
  listarRegistradosPagadosEntre(desde: string, hasta: string): Promise<PagoPrestacionData[]>;

  /** Por fecha de pago, el más reciente primero, hasta 300. */
  listar(filtro: FiltroPagosPrestaciones): Promise<PagoPrestacionData[]>;

  /** Pasa de registrado a anulado (atómico). `null` si ya no estaba registrado. */
  anular(
    id: string,
    anulacion: { anuladoPor?: string; anuladoEn: Date; motivoAnulacion?: string },
  ): Promise<PagoPrestacionData | null>;
}
