import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { app, dinero, fecha, idPk, marcasDeTiempo, politicaControl, ref } from '../../../../shared/db/base';
import type { BusinessAddOns } from '../../../control/domain/plans';

/**
 * Tablas de facturación (Wompi). Viven en el plano de control (conexión `control`
 * en Mongo): no pertenecen a una empresa, llevan `politicaControl` y se consultan
 * con `PostgresService.control(...)`.
 *
 * Igual que `directorio_empresas`: la empresa a la que apunta cada fila va en
 * `empresa_id` (la propiedad TS sigue siendo `businessId`) para no chocar con el
 * verificador de seguridad, que exige `politicaEmpresa` a toda tabla con `business_id`.
 *
 * El id de la fuente de pago de Wompi y los montos en centavos son enteros que
 * pueden crecer: `bigint` (modo número) y `dinero` respectivamente.
 */

const seq = () => bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity();

/** Suscripción recurrente, una por empresa. Mongo: `subscriptions`. */
export const suscripciones = app
  .table(
    'subscriptions',
    {
      id: idPk(),
      businessId: ref('empresa_id').notNull(),
      plan: text('plan').notNull(),
      billingCycle: text('billing_cycle').notNull().default('monthly'),
      addOns: jsonb('add_ons').$type<BusinessAddOns>().default({}),
      paymentSourceId: bigint('payment_source_id', { mode: 'number' }).notNull(),
      customerEmail: text('customer_email').notNull(),
      amountInCents: dinero('amount_in_cents').notNull(),
      status: text('status').notNull().default('pending'),
      currentPeriodEnd: fecha('current_period_end'),
      nextChargeAt: fecha('next_charge_at'),
      lastChargeAttemptAt: fecha('last_charge_attempt_at'),
      lastTransactionId: text('last_transaction_id'),
      failedAttempts: integer('failed_attempts').notNull().default(0),
      canceledAt: fecha('canceled_at'),
      accessEndedAt: fecha('access_ended_at'),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('subscriptions_empresa_uq').on(t.businessId),
      index('subscriptions_status_idx').on(t.status, t.nextChargeAt),
      politicaControl('subscriptions'),
    ],
  )
  .enableRLS();

/** Cobros de facturación. La referencia es única. Mongo: `billing_payments`. */
export const pagosFacturacion = app
  .table(
    'billing_payments',
    {
      id: idPk(),
      businessId: ref('empresa_id').notNull(),
      subscriptionId: text('subscription_id'),
      reference: text('reference').notNull(),
      kind: text('kind').notNull(),
      amountInCents: dinero('amount_in_cents').notNull(),
      status: text('status').notNull().default('pending'),
      wompiTransactionId: text('wompi_transaction_id'),
      plan: text('plan'),
      addOns: jsonb('add_ons').$type<BusinessAddOns>(),
      docPackages: integer('doc_packages'),
      billingCycle: text('billing_cycle'),
      applied: boolean('applied').notNull().default(false),
      applyingAt: fecha('applying_at'),
      effectsDone: text('effects_done').array().notNull().default(sql`'{}'::text[]`),
      applyVersion: integer('apply_version'),
      lastReconcileAt: fecha('last_reconcile_at'),
      ...marcasDeTiempo(),
      seq: seq(),
    },
    (t) => [
      // Idempotencia de los webhooks: una referencia, un pago (índice único de Mongo).
      uniqueIndex('billing_payments_reference_uq').on(t.reference),
      index('billing_payments_empresa_idx').on(t.businessId, t.createdAt),
      index('billing_payments_subscription_idx').on(t.subscriptionId),
      index('billing_payments_estado_idx').on(t.status, t.applied),
      // `reference` y `kind` se escriben por `create` (Mongoose rechaza `''`); `status` también
      // se escribe por `updateOne` sin validadores, así que no lleva check.
      check('billing_payments_reference_no_vacio', sql`${t.reference} <> ''`),
      check('billing_payments_kind_no_vacio', sql`${t.kind} <> ''`),
      check('billing_payments_empresa_no_vacio', sql`${t.businessId} <> ''`),
      politicaControl('billing_payments'),
    ],
  )
  .enableRLS();

/** Tarjeta guardada, una por empresa. Mongo: `billing_payment_methods`. */
export const metodosPago = app
  .table(
    'billing_payment_methods',
    {
      id: idPk(),
      businessId: ref('empresa_id').notNull(),
      paymentSourceId: bigint('payment_source_id', { mode: 'number' }).notNull(),
      customerEmail: text('customer_email').notNull(),
      brand: text('brand'),
      lastFour: text('last_four'),
      ...marcasDeTiempo(),
    },
    (t) => [uniqueIndex('billing_payment_methods_empresa_uq').on(t.businessId), politicaControl('billing_payment_methods')],
  )
  .enableRLS();
