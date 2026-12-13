/** Descuento posterior sin referencia a una venta (NC 22 de la FEV), en tipos planos. */

export interface NotaSinReferenciaData {
  id: string;
  /** Alias legado de `id`: el contrato HTTP y otros módulos aún leen `_id`. */
  _id: string;
  sedeId: string;
  customerId: string;

  /** Nombre y documento del cliente, copiados para leer sin cruzar colecciones. */
  customerName?: string;
  docNumber: string;
  concepto: '3' | '4' | '5' | '6';
  desde: string;
  hasta: string;

  /** Lo acreditado, con impuesto. */
  amount: number;

  /** IVA (2408) e INC (2495) que reversa, según el reparto de la nota. */
  iva: number;
  inc: number;
  refundMethod: 'cash' | 'transfer' | 'credit_note';
  reason: string;
  idempotencyKey: string;
  estado: 'en_curso' | 'pendiente_caja' | 'completa';

  /** Turno de quien la completa: otra petición con la misma llave espera (409). */
  procesandoHasta?: Date | null;
  cajaHecha: boolean;
  asientoHecho: boolean;

  /**
   * Lo que bajó la cartera viva del cliente (Cr 1305) antes de devolver el
   * resto por el medio elegido, igual que la devolución de un fiado.
   */
  abonoCartera: number;

  /** La cartera ya se abonó (o no había): un reintento no vuelve a abonar. */
  carteraHecha: boolean;

  /**
   * Reparto de la nota entre las ventas del periodo, por producto (tope
   * cruzado): `alreadyReturned` lo suma a lo rebajado de cada venta.
   */
  asignaciones: { saleId: string; productId: string; amount: number; tax: number }[];

  /** La nota crédito emitida (`NotaFiscalOperacion`). */
  notaFiscal?: Record<string, unknown>;
  userId: string;
  userEmail: string;

  createdAt?: Date;
  updatedAt?: Date;
}

