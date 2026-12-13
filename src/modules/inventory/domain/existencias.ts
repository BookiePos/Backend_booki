import type { MovementType } from './inventory.constants';

/**
 * Tipos planos de existencias, lotes y kardex (sin Mongoose ni ObjectId).
 */

/** Existencia consolidada de un producto en una sede. */
export interface ExistenciaData {
  id: string;
  /** Alias legado de `id` (ver `ProductoData`). */
  _id: string;
  productId: string;
  sedeId: string;
  qty: number;
  minStock?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Lote de un producto en una sede. */
export interface LoteData {
  id: string;
  _id: string;
  productId: string;
  sedeId: string;
  lotCode: string;
  supplier?: string;
  supplierId?: string;
  expiresAt?: Date | null;
  qty: number;
  initialQty: number;
  unitCost: number;
  receivedAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export type NuevoLote = Omit<LoteData, 'id' | '_id' | 'createdAt' | 'updatedAt'>;

/** Una línea del kardex. */
export interface MovimientoData {
  id: string;
  _id: string;
  type: MovementType;
  productId: string;
  sedeId: string;
  lotId?: string;
  delta: number;
  balanceAfter: number;
  unitCost?: number;
  reason?: string;
  note?: string;
  transferGroupId?: string;
  userId: string;
  userEmail?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export type NuevoMovimiento = Omit<MovimientoData, 'id' | '_id' | 'createdAt' | 'updatedAt'>;

/**
 * Alcance por sede de una consulta: una sede concreta, o las sedes permitidas
 * del usuario (aislamiento), o ninguna restricción.
 */
export interface FiltroSede {
  sedeId?: string;
  restringirA?: string[] | null;
}

/** Resumen de los lotes vigentes de un producto en una sede. */
export interface ResumenLotes {
  productId: string;
  sedeId: string;
  lotCount: number;
  nextExpiresAt: Date | null;
  /** Σ (qty × unitCost) de los lotes: costo real de lo que hay en bodega. */
  value: number;
}

/** Cuánto quedó de la muestra sembrada de una plantilla (ver `darDeBajaMuestra`). */
export interface ResumenMuestra {
  sembrado: number;
  bajas: number;
}

/** Estado de vencimiento por el que se filtran los lotes abiertos. */
export type EstadoVencimiento = 'all' | 'expired' | 'expiring' | 'ok';

/** Lo que cambió una fusión en las colecciones de otros módulos. */
export interface ReferenciasRepuntadas {
  catalog: number;
  recipes: number;
  purchaseOrders: number;
  productionOrders: number;
  scans: number;
  aliases: number;
}
