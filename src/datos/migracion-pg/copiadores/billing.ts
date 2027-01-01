import {
  metodosPago,
  pagosFacturacion,
  suscripciones,
} from '../../../modules/billing/infrastructure/postgres/billing.schema';
import { directo } from '../definir';
import type { Copiador } from '../tipos';

/**
 * Cobro de la suscripción (base de control de Mongo): tablas de CONTROL, sin
 * `business_id` de tenancy. El `businessId` del documento es un DATO (columna
 * `empresa_id`) y se copia del documento, no de la empresa de la copia.
 * `billing_payments.seq` (identidad) sigue el orden de `_id`.
 */
export const copiadoresBilling: Copiador[] = [
  directo({ nombre: 'subscriptions', alcance: 'control', coleccion: 'subscriptions', tabla: suscripciones, sumas: ['amountInCents', 'failedAttempts'] }),
  directo({ nombre: 'billing_payments', alcance: 'control', coleccion: 'billing_payments', tabla: pagosFacturacion, sumas: ['amountInCents', 'docPackages'] }),
  directo({ nombre: 'billing_payment_methods', alcance: 'control', coleccion: 'billing_payment_methods', tabla: metodosPago }),
];
