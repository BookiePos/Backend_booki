import type { MetodoPagoData, NuevoMetodoPago } from '../suscripcion';

export const METODO_PAGO_REPOSITORY = Symbol('MetodoPagoRepository');

/** La tarjeta guardada por empresa (control-plane). */
export interface MetodoPagoRepository {
  buscarPorEmpresa(businessId: string): Promise<MetodoPagoData | null>;

  /** La crea o la reemplaza (una por empresa). */
  guardar(businessId: string, metodo: NuevoMetodoPago): Promise<void>;
}
