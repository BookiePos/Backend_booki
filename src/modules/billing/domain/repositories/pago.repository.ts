import type { NuevoPago, PagoData } from '../suscripcion';

export const PAGO_REPOSITORY = Symbol('PagoRepository');

/** Cobros de facturación (control-plane). La referencia es única. */
export interface PagoRepository {
  /** @throws el error del índice único si la referencia ya existe. */
  crear(datos: NuevoPago): Promise<PagoData>;

  buscarPorReferencia(reference: string): Promise<PagoData | null>;

  buscarDeEmpresaPorReferencia(businessId: string, reference: string): Promise<PagoData | null>;

  /** Los últimos `tope` pagos de la empresa, el más reciente primero. */
  listarRecientesDeEmpresa(businessId: string, tope: number): Promise<PagoData[]>;

  fijarTransaccion(id: string, wompiTransactionId: string): Promise<void>;

  /**
   * Pendientes con transacción creados antes de `antesDe`: primero los que hace
   * más tiempo no se concilian (nunca = primero).
   */
  listarPendientesParaConciliar(antesDe: Date, tope: number): Promise<PagoData[]>;

  marcarConciliado(id: string, cuando: Date): Promise<void>;

  /**
   * Aprobados de esa versión del protocolo sin aplicar cuya reserva no existe o
   * caducó antes de `caducadaAntes`, los menos recientemente tocados primero.
   */
  listarAprobadosSinTerminar(version: number, caducadaAntes: Date, tope: number): Promise<PagoData[]>;

  /**
   * Transición ATÓMICA `pending` → `estado` (solo si no está aplicado).
   * `false` = otro proceso ya lo movió.
   */
  pasarDePendienteA(id: string, estado: string): Promise<boolean>;

  /**
   * RESERVA atómica de la aplicación de un pago aprobado: gana quien lo deja
   * `approved` con `applyingAt`, si no está aplicado, no hay reserva viva y no
   * es un aprobado del protocolo anterior. `null` = otro lo aplica o ya lo aplicó.
   */
  reservarAplicacion(
    id: string,
    ahora: Date,
    caducadaAntes: Date,
    version: number,
  ): Promise<PagoData | null>;

  /** Anota que ese paso del efecto ya se hizo (sin repetir). */
  anotarEfecto(id: string, nombre: string): Promise<void>;

  /** Suelta la reserva, solo si sigue siendo la de `applyingAt`. */
  soltarReserva(id: string, applyingAt: Date): Promise<void>;

  /** Cierra la aplicación: `applied: true` y sin reserva. */
  cerrarAplicacion(id: string): Promise<void>;
}
