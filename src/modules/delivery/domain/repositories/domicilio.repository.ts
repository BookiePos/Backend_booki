import type { DeliveryStatus } from '../delivery.constants';
import type { VentaData } from '../../../sales/domain/venta';

export const DOMICILIO_REPOSITORY = Symbol('DomicilioRepository');

/**
 * Cambios del seguimiento de una entrega. `undefined` = no tocar; `null` en
 * los opcionales = quitar el campo.
 */
export interface CambiosEntrega {
  status: DeliveryStatus;
  courier?: string | null;
  dispatchedAt?: Date | null;
  deliveredAt?: Date | null;
  failureReason?: string | null;
}

/** Seguimiento de domicilios: lee las ventas a domicilio y marca el estado de la entrega. */
export interface DomicilioRepository {
  /**
   * Ventas a domicilio no anuladas de la sede creadas en el rango, las más
   * viejas primero, hasta `limite`. `estado` filtra por estado de la entrega.
   */
  listarDelRango(
    filtro: { sedeId: string; desde: Date; hasta: Date; estado?: DeliveryStatus },
    limite: number,
  ): Promise<VentaData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarVenta(id: string): Promise<VentaData | null>;

  /** Aplica los cambios SOLO al bloque `delivery` de la venta. `null` si no existe. */
  actualizarEntrega(id: string, cambios: CambiosEntrega): Promise<VentaData | null>;
}
