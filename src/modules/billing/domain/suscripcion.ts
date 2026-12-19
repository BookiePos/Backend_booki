import type { BusinessAddOns } from '../../control/domain/plans';

/**
 * Tipos planos de la facturación (sin Mongoose). Los repositorios entregan y
 * reciben esto; qué base los guarda es asunto de la infraestructura.
 */

/** Cambios a una fila: `undefined` = no tocar, `null` = quitar el campo. */
export type Cambios<T> = { [K in keyof T]?: T[K] | null };

/** La suscripción de una empresa (una por empresa). */
export interface SuscripcionData {
  id: string;
  /** Alias legado de `id`: la respuesta HTTP sigue leyendo `_id`. */
  _id: string;
  businessId: string;
  plan: string;
  billingCycle: string;
  addOns?: BusinessAddOns;
  paymentSourceId: number;
  customerEmail: string;
  amountInCents: number;
  status: string;
  currentPeriodEnd?: Date;
  nextChargeAt?: Date;
  lastChargeAttemptAt?: Date;
  lastTransactionId?: string;
  failedAttempts: number;
  canceledAt?: Date;
  accessEndedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Lo que fija un alta o cambio de plan sobre la suscripción. */
export interface AltaSuscripcion {
  plan: string;
  billingCycle: string;
  addOns: BusinessAddOns;
  paymentSourceId: number;
  customerEmail: string;
  amountInCents: number;
  status: string;
  lastChargeAttemptAt: Date;
  failedAttempts: number;
}

export type CambiosSuscripcion = Cambios<
  Omit<SuscripcionData, 'id' | '_id' | 'businessId' | 'createdAt' | 'updatedAt'>
>;

/** Un cobro (alta, renovación o paquete de documentos). */
export interface PagoData {
  id: string;
  _id: string;
  businessId: string;
  subscriptionId?: string;
  reference: string;
  kind: string;
  amountInCents: number;
  status: string;
  wompiTransactionId?: string;
  plan?: string;
  addOns?: BusinessAddOns;
  docPackages?: number;
  billingCycle?: string;
  applied: boolean;
  applyingAt?: Date | null;
  effectsDone: string[];
  applyVersion?: number;
  lastReconcileAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Datos para crear un pago: sin lo que pone la base. */
export interface NuevoPago {
  businessId: string;
  subscriptionId?: string;
  reference: string;
  kind: string;
  amountInCents: number;
  status: string;
  plan?: string;
  addOns?: BusinessAddOns;
  docPackages?: number;
  billingCycle?: string;
}

/** La tarjeta guardada de una empresa. */
export interface MetodoPagoData {
  id: string;
  _id: string;
  businessId: string;
  paymentSourceId: number;
  customerEmail: string;
  brand?: string | null;
  lastFour?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface NuevoMetodoPago {
  paymentSourceId: number;
  customerEmail: string;
  brand: string | null;
  lastFour: string | null;
}
