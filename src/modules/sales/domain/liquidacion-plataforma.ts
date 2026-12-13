import type { PlatformCode } from './platform-orders';

/** Liquidación de una plataforma de domicilios, en tipos planos. Montos en COP entero. */

export interface LiquidacionPlataformaData {
  id: string;
  /** Alias legado de `id`: el contrato HTTP y otros módulos aún leen `_id`. */
  _id: string;
  platform: PlatformCode;
  sedeId: string;

  /** Pedidos (ventas) que esta liquidación cobró. */
  saleIds: string[];

  /** Lo que la plataforma debía por esos pedidos (Σ total + domicilio). */
  gross: number;

  /** Lo consignado al negocio (neto). */
  received: number;

  /** Comisión y ajustes de la plataforma (gasto, sin IVA). */
  commission: number;

  /** IVA de la comisión, si el negocio lo descuenta. */
  commissionIva: number;

  /** Retenciones que practicó la plataforma (anticipos a favor). */
  retefuente: number;
  reteIca: number;
  reteIva: number;

  /** Precio de la plataforma menos precio del POS, con signo. */
  ajustePrecio: number;

  /** Si el IVA de la comisión se descontó (2408) o fue mayor valor del gasto. */
  ivaDescontable: boolean;

  /** Fecha de la consignación (YYYY-MM-DD). */
  date: string;
  note?: string;
  status: 'active' | 'voiding' | 'void';
  createdByEmail?: string;
  voidedByEmail?: string;
  voidedAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

