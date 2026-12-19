import type { PurchaseOrderStatus } from './purchasing.constants';

/**
 * Tipos planos de compras (sin Mongoose ni ObjectId). Los repositorios entregan
 * y reciben esto; qué base los guarda es asunto de la infraestructura. Todos los
 * ids y referencias viajan como cadena. `_id` es el alias legado de `id` que
 * sigue leyendo el contrato HTTP.
 */

/** Renglón de una orden de compra. */
export interface RenglonCompraData {
  productId?: string;
  description: string;
  qty: number;
  qtyReceived: number;
  unitCost: number;
  inPurchaseUnits: boolean;
  purchaseUnit?: string;
  purchaseFactor?: number;
  taxCode?: string;
  subtotal: number;
  taxAmount: number;
}

/** Renglón que entró dentro de una recepción. */
export interface RenglonRecepcionData {
  lineIndex: number;
  qty: number;
  lotCode?: string;
  expiresAt?: string;
}

/** Una recepción (parcial o total) de la orden. `_id` es el sourceId de su asiento. */
export interface RecepcionData {
  _id: string;
  date: string;
  lines: RenglonRecepcionData[];
  note?: string;
  userEmail: string;
  /** CxP generada por esta recepción, si aplica. */
  payableId?: string;
  at?: Date;
}

export interface OrdenCompraData {
  id: string;
  _id: string;
  number: string;
  sedeId: string;
  supplierId?: string;
  supplierName: string;
  status: PurchaseOrderStatus;
  issueDate: string;
  expectedDate?: string;
  lines: RenglonCompraData[];
  subtotal: number;
  taxAmount: number;
  total: number;
  receipts: RecepcionData[];
  note?: string;
  createdByEmail: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Lo que se envía para crear: sin lo que pone la base. */
export type NuevaOrdenCompra = Omit<
  OrdenCompraData,
  'id' | '_id' | 'createdAt' | 'updatedAt' | 'receipts'
>;

/** Cambios de una orden en borrador (`undefined` = no tocar). */
export interface CambiosOrdenCompra {
  supplierId?: string;
  supplierName?: string;
  expectedDate?: string;
  note?: string;
  /** Si viene, reemplaza los renglones y los totales juntos. */
  renglones?: {
    lines: RenglonCompraData[];
    subtotal: number;
    taxAmount: number;
    total: number;
  };
}
