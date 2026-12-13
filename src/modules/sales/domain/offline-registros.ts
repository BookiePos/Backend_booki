/** Registros del modo sin conexión (reservas de consecutivos, candados por UUID y bandeja de conflictos). */

/** Bloque de consecutivos `FVC-` entregado a un terminal, atado a un turno de caja. */
export interface ReservaOfflineData {
  id: string;
  /** Alias legado de `id`: el contrato HTTP y otros módulos aún leen `_id`. */
  _id: string;
  sedeId: string;
  cajaSessionId: string;
  userId: string;
  userEmail: string;

  /** Identificador del terminal (lo genera el navegador; solo trazabilidad). */
  deviceId: string;
  prefix: string;
  from: number;
  to: number;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Candado de una venta offline por su UUID (el `id` es el UUID). */
export interface ReclamoOfflineData {
  id: string;
  /** Igual que `id`: el UUID de la venta offline. */
  _id: string;
  sedeId: string;
  saleNumber: string;
  reservationId: string;
  userId: string;
  status: 'processing' | 'done';
  saleId?: string;
  createdAt?: Date;
}

/** Venta offline que chocó al sincronizar (el `id` es el UUID). */
export interface ConflictoOfflineData {
  id: string;
  /** Igual que `id`: el UUID de la venta offline. */
  _id: string;
  sedeId: string;
  saleNumber: string;
  reason: string;
  message: string;
  userId: string;
  userEmail?: string;
  soldAt?: Date;
  expectedGrandTotal?: number;

  /** El cuerpo de la sincronización tal cual, para poder reintentarla. */
  payload: Record<string, unknown>;
  status: 'abierto' | 'resuelto';
  saleId?: string;
  resolvedById?: string;
  resolvedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

