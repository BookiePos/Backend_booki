import type { SalePaymentsView } from '../../sales/domain/sale-payments';
import type { CajaMovementType, CajaStatus } from './caja.constants';

/**
 * Turnos y movimientos de caja en tipos planos (sin Mongoose ni ObjectId).
 * Montos en COP entero.
 */

/** Turno de caja de una sede. Solo puede haber uno `open` por sede a la vez. */
export interface SesionCaja {
  id: string;
  /**
   * Alias legado de `id`: las respuestas HTTP y varios módulos siguen leyendo
   * `_id`. Desaparece cuando se retire el contrato viejo.
   */
  _id: string;
  sedeId: string;
  status: CajaStatus;
  /** Efectivo con el que se abre la caja (base = billetes + monedas). */
  openingAmount: number;
  openingBills?: number;
  openingCoins?: number;
  openedById: string;
  openedByEmail: string;
  openedByName?: string;
  openedAt: Date;
  note?: string;
  /** Constancias del modo sin conexión: solo informativas, no mueven el arqueo. */
  offlineNotes?: string[];
  closedAt?: Date;
  closedById?: string;
  closedByEmail?: string;
  closedByName?: string;
  countedAmount?: number;
  countedBills?: number;
  countedCoins?: number;
  expectedCash?: number;
  /** Contado − esperado (positivo sobra, negativo falta). */
  difference?: number;
  toleranceApplied?: number;
  withinTolerance?: boolean;
  salesCount?: number;
  salesTotal?: number;
  cashSalesTotal?: number;
  movementsIn?: number;
  movementsOut?: number;
  closeNote?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Lo que se guarda al abrir el turno; el id lo pone el repositorio. */
export type NuevaSesionCaja = Pick<
  SesionCaja,
  | 'sedeId'
  | 'openingAmount'
  | 'openingBills'
  | 'openingCoins'
  | 'openedById'
  | 'openedByEmail'
  | 'openedByName'
  | 'openedAt'
  | 'note'
>;

/** Lo que se congela al cerrar el turno. */
export type CierreSesionCaja = Required<
  Pick<
    SesionCaja,
    | 'closedAt'
    | 'closedById'
    | 'closedByEmail'
    | 'closedByName'
    | 'countedAmount'
    | 'expectedCash'
    | 'difference'
    | 'toleranceApplied'
    | 'withinTolerance'
    | 'salesCount'
    | 'salesTotal'
    | 'cashSalesTotal'
    | 'movementsIn'
    | 'movementsOut'
  >
> &
  Pick<SesionCaja, 'countedBills' | 'countedCoins' | 'closeNote'>;

/** Movimiento manual de efectivo dentro de un turno de caja. */
export interface MovimientoCaja {
  id: string;
  /** Alias legado de `id` (ver `SesionCaja._id`). */
  _id: string;
  sessionId: string;
  sedeId: string;
  type: CajaMovementType;
  /** Siempre positivo; el tipo define el signo. */
  amount: number;
  reason?: string;
  note?: string;
  userId: string;
  userEmail: string;
  userName?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export type NuevoMovimientoCaja = Omit<MovimientoCaja, 'id' | '_id' | 'createdAt' | 'updatedAt'>;

/** Ya hay una caja abierta en esa sede (índice único parcial, o ganó otra apertura). */
export class CajaYaAbiertaError extends Error {
  constructor() {
    super('Ya hay una caja abierta en esta sede');
  }
}

/** Una venta completada del turno, con lo que hace falta para el arqueo. */
export type VentaDelTurno = SalePaymentsView;
