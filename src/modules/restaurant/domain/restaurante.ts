import type { RestaurantOrderStatus, TableStatus } from './restaurant.constants';
import type { TotalesComanda } from './totales-comanda';

/**
 * Tipos planos de restaurante (sin Mongoose ni ObjectId). Los repositorios
 * entregan y reciben esto; qué base los guarda es asunto de la infraestructura.
 * Todos los ids y referencias viajan como cadena. `_id` es el alias legado de
 * `id` que sigue leyendo el contrato HTTP.
 */

export interface MesaData {
  id: string;
  _id: string;
  sedeId: string;
  name: string;
  zone: string;
  seats: number;
  status: TableStatus;
  /** Comanda abierta actualmente en la mesa, si la hay. */
  currentOrderId?: string | null;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface NuevaMesa {
  sedeId: string;
  name: string;
  zone: string;
  seats: number;
  status: TableStatus;
}

/** Cambios de una mesa (`undefined` = no tocar). */
export interface CambiosMesa {
  name?: string;
  zone?: string;
  seats?: number;
  active?: boolean;
}

/** Ítem de una comanda; `_id` es el de su subdocumento. */
export interface ItemComandaData {
  _id: string;
  productId?: string;
  name: string;
  qty: number;
  unitPrice: number;
  note?: string;
  /** Estación de cocina donde se prepara. */
  station?: string;
  /** Ya se envió a cocina (para no reimprimir la comanda). */
  sentToKitchen: boolean;
}

export type NuevoItemComanda = Omit<ItemComandaData, '_id'>;

export interface ComandaData {
  id: string;
  _id: string;
  number: string;
  sedeId: string;
  tableId: string;
  tableName: string;
  zone?: string;
  guests: number;
  status: RestaurantOrderStatus;
  items: ItemComandaData[];
  subtotal: number;
  incRate: number;
  incAmount: number;
  tipRate: number;
  tipAccepted: boolean;
  tipAmount: number;
  total: number;
  waiterEmail: string;
  /** Cuenta del POS creada al "enviar a caja". */
  posOrderId?: string;
  sentAt?: Date;
  billedAt?: Date;
  closedAt?: Date;
  cancelReason?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export type NuevaComanda = Omit<
  ComandaData,
  'id' | '_id' | 'items' | 'createdAt' | 'updatedAt' | 'posOrderId' | 'sentAt' | 'billedAt' | 'closedAt' | 'cancelReason'
>;

/** Cambios de una comanda (`undefined` = no tocar; `posOrderId: null` = quitarla). */
export interface CambiosComanda {
  status?: RestaurantOrderStatus;
  tipRate?: number;
  tipAccepted?: boolean;
  totales?: TotalesComanda;
  posOrderId?: string | null;
  billedAt?: Date;
  closedAt?: Date;
  cancelReason?: string;
}
