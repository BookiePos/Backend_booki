import type { AltaSuscripcion, CambiosSuscripcion, SuscripcionData } from '../suscripcion';

export const SUSCRIPCION_REPOSITORY = Symbol('SuscripcionRepository');

/** Suscripciones de las empresas (control-plane, no por tenant). Una por empresa. */
export interface SuscripcionRepository {
  buscarPorEmpresa(businessId: string): Promise<SuscripcionData | null>;

  /** Crea o reescribe la suscripción de la empresa (upsert) con esos datos. */
  guardarAlta(businessId: string, alta: AltaSuscripcion): Promise<SuscripcionData>;

  /** Aplica los cambios (`null` quita el campo, `undefined` no toca). */
  actualizar(id: string, cambios: CambiosSuscripcion): Promise<void>;

  /** Apunta la suscripción de la empresa (si la hay) a la tarjeta nueva. */
  apuntarATarjeta(businessId: string, paymentSourceId: number, customerEmail: string): Promise<void>;

  /** Activas con el próximo cobro vencido a `ahora`. */
  listarPorCobrar(ahora: Date): Promise<SuscripcionData[]>;

  listarEnMora(): Promise<SuscripcionData[]>;

  /** Canceladas con el período pagado vencido y el acceso aún sin retirar. */
  listarCanceladasSinRetirar(ahora: Date): Promise<SuscripcionData[]>;

  /**
   * Reserva ATÓMICA del intento de cobro: solo gana quien cambia
   * `lastChargeAttemptAt` desde el valor que leyó (y con el mismo estado).
   * Con `proximoCobro` (suscripción activa) exige además que el cobro siga
   * vencido a `ahora` y lo adelanta. `false` = otro barrido ya la reservó.
   */
  reservarIntentoDeCobro(
    sub: Pick<SuscripcionData, 'id' | 'status' | 'lastChargeAttemptAt'>,
    intento: Date,
    cobro?: { ahora: Date; proximoCobro: Date },
  ): Promise<boolean>;
}
