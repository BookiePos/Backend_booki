import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  app,
  businessId,
  dinero,
  fecha,
  idPk,
  marcasDeTiempo,
  noVacio,
  politicaEmpresa,
  ref,
} from '../../../../shared/db/base';
import type {
  AccountAutoKey,
  AccountType,
  BudgetScenario,
  BudgetStatus,
  CategoryAutoSource,
  CategoryKind,
  ExpenseStatus,
  FinancePaymentMethod,
  MovementDirection,
  MovementSource,
  PayableStatus,
  ReceivableStatus,
  RecurrenceFrequency,
} from '../../domain/finance.constants';
import type { ReconChannel } from '../../domain/payment-reconciliation';
import type { LineaPresupuestoData } from '../../domain/finanzas';

/**
 * Tablas de empresa de finanzas (`biz_<id>` en Mongo). Las propiedades TS llevan
 * el nombre exacto del campo Mongo. `seq` (identity) es el desempate estable de
 * los listados por fecha: empatar en `created_at` daba resultados al azar.
 *
 * Hijas (Mongo las embebía): abonos de CxC y CxP y descuentos de la cartera.
 * Cada una lleva su `business_id` (RLS no sigue llaves foráneas).
 */

/** `finance_categories`. */
export const financeCategories = app
  .table(
    'finance_categories',
    {
      id: idPk(),
      businessId: businessId(),
      name: text('name').notNull(),
      kind: text('kind').$type<CategoryKind>().notNull(),
      accountCode: text('account_code'),
      system: boolean('system').notNull().default(false),
      autoSource: text('auto_source').$type<CategoryAutoSource>(),
      active: boolean('active').notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('finance_categories_business_kind_active_idx').on(t.businessId, t.kind, t.active),
      index('finance_categories_business_system_idx').on(t.businessId, t.system),
      noVacio('finance_categories', t.name),
      politicaEmpresa('finance_categories'),
    ],
  )
  .enableRLS();

/** `finance_expenses`. */
export const financeExpenses = app
  .table(
    'finance_expenses',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      sedeId: ref('sede_id').notNull(),
      categoryId: ref('category_id').notNull(),
      categoryName: text('category_name').notNull(),
      concept: text('concept').notNull(),
      amount: dinero('amount').notNull(),
      taxAmount: dinero('tax_amount').notNull().default(0),
      withholdingAmount: dinero('withholding_amount').notNull().default(0),
      date: text('date').notNull(),
      status: text('status').$type<ExpenseStatus>().notNull().default('paid'),
      paymentMethod: text('payment_method').$type<FinancePaymentMethod>(),
      supplierId: ref('supplier_id'),
      supplierName: text('supplier_name'),
      recurring: boolean('recurring').notNull().default(false),
      recurringTemplateId: ref('recurring_template_id'),
      recurringPeriod: text('recurring_period'),
      note: text('note'),
      createdByEmail: text('created_by_email').notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('finance_expenses_business_sede_date_idx').on(t.businessId, t.sedeId, t.date),
      index('finance_expenses_business_category_date_idx').on(t.businessId, t.categoryId, t.date),
      index('finance_expenses_business_status_idx').on(t.businessId, t.status),
      // Anti-duplicado de la generación recurrente: 1 gasto por plantilla + ocurrencia.
      uniqueIndex('finance_expenses_plantilla_ocurrencia_uq')
        .on(t.businessId, t.recurringTemplateId, t.recurringPeriod)
        .where(sql`${t.recurringTemplateId} is not null`),
      check('finance_expenses_amount_check', sql`${t.amount} >= 0`),
      check('finance_expenses_tax_check', sql`${t.taxAmount} >= 0`),
      check('finance_expenses_withholding_check', sql`${t.withholdingAmount} >= 0`),
      noVacio('finance_expenses', t.categoryName),
      noVacio('finance_expenses', t.concept),
      noVacio('finance_expenses', t.date),
      noVacio('finance_expenses', t.createdByEmail),
      politicaEmpresa('finance_expenses'),
    ],
  )
  .enableRLS();

/** `finance_recurring_expenses`: plantillas de gasto recurrente. */
export const financeRecurringExpenses = app
  .table(
    'finance_recurring_expenses',
    {
      id: idPk(),
      businessId: businessId(),
      sedeId: ref('sede_id').notNull(),
      categoryId: ref('category_id').notNull(),
      categoryName: text('category_name').notNull(),
      concept: text('concept').notNull(),
      amount: dinero('amount').notNull(),
      taxAmount: dinero('tax_amount').notNull().default(0),
      frequency: text('frequency').$type<RecurrenceFrequency>().notNull().default('monthly'),
      dayOfMonth: integer('day_of_month').notNull().default(1),
      startDate: text('start_date').notNull(),
      endDate: text('end_date'),
      defaultStatus: text('default_status').$type<ExpenseStatus>().notNull().default('payable'),
      paymentMethod: text('payment_method').$type<FinancePaymentMethod>(),
      supplierId: ref('supplier_id'),
      supplierName: text('supplier_name'),
      note: text('note'),
      active: boolean('active').notNull().default(true),
      autoGenerate: boolean('auto_generate').notNull().default(true),
      lastGeneratedDate: text('last_generated_date'),
      createdByEmail: text('created_by_email').notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('finance_recurring_expenses_business_sede_active_idx').on(t.businessId, t.sedeId, t.active),
      index('finance_recurring_expenses_business_active_auto_idx').on(t.businessId, t.active, t.autoGenerate),
      check('finance_recurring_expenses_amount_check', sql`${t.amount} >= 0`),
      check('finance_recurring_expenses_tax_check', sql`${t.taxAmount} >= 0`),
      check('finance_recurring_expenses_day_check', sql`${t.dayOfMonth} between 1 and 28`),
      noVacio('finance_recurring_expenses', t.categoryName),
      noVacio('finance_recurring_expenses', t.concept),
      noVacio('finance_recurring_expenses', t.startDate),
      noVacio('finance_recurring_expenses', t.createdByEmail),
      politicaEmpresa('finance_recurring_expenses'),
    ],
  )
  .enableRLS();

/** `finance_payables`: cuentas por pagar. */
export const financePayables = app
  .table(
    'finance_payables',
    {
      id: idPk(),
      businessId: businessId(),
      sedeId: ref('sede_id').notNull(),
      supplierId: ref('supplier_id'),
      supplierName: text('supplier_name').notNull(),
      categoryId: ref('category_id'),
      docNumber: text('doc_number'),
      issueDate: text('issue_date').notNull(),
      dueDate: text('due_date').notNull(),
      amount: dinero('amount').notNull(),
      paidAmount: dinero('paid_amount').notNull().default(0),
      status: text('status').$type<PayableStatus>().notNull().default('open'),
      note: text('note'),
      createdByEmail: text('created_by_email').notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('finance_payables_business_sede_status_idx').on(t.businessId, t.sedeId, t.status),
      index('finance_payables_business_status_due_idx').on(t.businessId, t.status, t.dueDate),
      check('finance_payables_amount_check', sql`${t.amount} >= 0`),
      check('finance_payables_paid_check', sql`${t.paidAmount} >= 0`),
      noVacio('finance_payables', t.supplierName),
      noVacio('finance_payables', t.issueDate),
      noVacio('finance_payables', t.dueDate),
      noVacio('finance_payables', t.createdByEmail),
      politicaEmpresa('finance_payables'),
    ],
  )
  .enableRLS();

/** `finance_payable_payments` (hija): abonos de una cuenta por pagar. */
export const financePayablePayments = app
  .table(
    'finance_payable_payments',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      payableId: ref('payable_id').notNull(),
      date: text('date').notNull(),
      amount: dinero('amount').notNull(),
      method: text('method').$type<FinancePaymentMethod>(),
      note: text('note'),
      userEmail: text('user_email').notNull(),
      createdAt: fecha('created_at').notNull().defaultNow(),
    },
    (t) => [
      index('finance_payable_payments_business_payable_idx').on(t.businessId, t.payableId),
      check('finance_payable_payments_amount_check', sql`${t.amount} >= 0`),
      politicaEmpresa('finance_payable_payments'),
    ],
  )
  .enableRLS();

/** `finance_receivables`: cuentas por cobrar (fiado). */
export const financeReceivables = app
  .table(
    'finance_receivables',
    {
      id: idPk(),
      businessId: businessId(),
      sedeId: ref('sede_id').notNull(),
      customerId: ref('customer_id'),
      customerName: text('customer_name').notNull(),
      customerDoc: text('customer_doc'),
      customerPhone: text('customer_phone'),
      saleId: ref('sale_id'),
      docNumber: text('doc_number'),
      issueDate: text('issue_date').notNull(),
      dueDate: text('due_date').notNull(),
      amount: dinero('amount').notNull(),
      paidAmount: dinero('paid_amount').notNull().default(0),
      status: text('status').$type<ReceivableStatus>().notNull().default('open'),
      note: text('note'),
      createdByEmail: text('created_by_email').notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('finance_receivables_business_sede_status_idx').on(t.businessId, t.sedeId, t.status),
      index('finance_receivables_business_status_due_idx').on(t.businessId, t.status, t.dueDate),
      index('finance_receivables_business_customer_idx').on(t.businessId, t.customerId),
      index('finance_receivables_business_sale_idx').on(t.businessId, t.saleId),
      check('finance_receivables_amount_check', sql`${t.amount} >= 0`),
      check('finance_receivables_paid_check', sql`${t.paidAmount} >= 0`),
      noVacio('finance_receivables', t.customerName),
      noVacio('finance_receivables', t.issueDate),
      noVacio('finance_receivables', t.dueDate),
      noVacio('finance_receivables', t.createdByEmail),
      politicaEmpresa('finance_receivables'),
    ],
  )
  .enableRLS();

/** `finance_receivable_payments` (hija): abonos de una cuenta por cobrar. */
export const financeReceivablePayments = app
  .table(
    'finance_receivable_payments',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      receivableId: ref('receivable_id').notNull(),
      date: text('date').notNull(),
      amount: dinero('amount').notNull(),
      method: text('method').$type<FinancePaymentMethod>(),
      note: text('note'),
      userEmail: text('user_email').notNull(),
      createdAt: fecha('created_at').notNull().defaultNow(),
    },
    (t) => [
      index('finance_receivable_payments_business_receivable_idx').on(t.businessId, t.receivableId),
      check('finance_receivable_payments_amount_check', sql`${t.amount} >= 0`),
      politicaEmpresa('finance_receivable_payments'),
    ],
  )
  .enableRLS();

/**
 * `finance_receivable_adjustments` (hija): descuentos a la cartera (`ajustes` en
 * Mongo), uno por devolución o nota (`returnId`). Se consultan por `returnId`.
 */
export const financeReceivableAdjustments = app
  .table(
    'finance_receivable_adjustments',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      receivableId: ref('receivable_id').notNull(),
      date: text('date').notNull(),
      amount: dinero('amount').notNull(),
      returnId: text('return_id').notNull(),
      motivo: text('motivo').notNull(),
      userEmail: text('user_email').notNull(),
      createdAt: fecha('created_at').notNull().defaultNow(),
    },
    (t) => [
      index('finance_receivable_adjustments_business_receivable_idx').on(t.businessId, t.receivableId),
      index('finance_receivable_adjustments_business_return_idx').on(t.businessId, t.returnId),
      politicaEmpresa('finance_receivable_adjustments'),
    ],
  )
  .enableRLS();

/** `finance_accounts`: cuentas de tesorería. El saldo no se guarda: apertura + Σ movimientos. */
export const financeAccounts = app
  .table(
    'finance_accounts',
    {
      id: idPk(),
      businessId: businessId(),
      sedeId: ref('sede_id'),
      name: text('name').notNull(),
      type: text('type').$type<AccountType>().notNull(),
      openingBalance: dinero('opening_balance').notNull().default(0),
      active: boolean('active').notNull().default(true),
      autoMethods: text('auto_methods')
        .array()
        .$type<AccountAutoKey[]>()
        .notNull()
        .default(sql`'{}'::text[]`),
      note: text('note'),
      lastReconciledDate: text('last_reconciled_date'),
      lastReconciledBalance: dinero('last_reconciled_balance'),
      lastReconciledAt: fecha('last_reconciled_at'),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('finance_accounts_business_sede_active_idx').on(t.businessId, t.sedeId, t.active),
      noVacio('finance_accounts', t.name),
      politicaEmpresa('finance_accounts'),
    ],
  )
  .enableRLS();

/** `finance_movements`: movimientos de las cuentas de tesorería. */
export const financeMovements = app
  .table(
    'finance_movements',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      accountId: ref('account_id').notNull(),
      sedeId: ref('sede_id'),
      date: text('date').notNull(),
      direction: text('direction').$type<MovementDirection>().notNull(),
      amount: dinero('amount').notNull(),
      categoryId: ref('category_id'),
      concept: text('concept').notNull(),
      reconciled: boolean('reconciled').notNull().default(false),
      sourceType: text('source_type').$type<MovementSource>().notNull().default('manual'),
      sourceId: text('source_id'),
      auto: boolean('auto').notNull().default(false),
      createdByEmail: text('created_by_email').notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('finance_movements_business_account_date_idx').on(t.businessId, t.accountId, t.date),
      // Un solo movimiento automático por operación origen (idempotencia del auto-posteo).
      uniqueIndex('finance_movements_origen_auto_uq')
        .on(t.businessId, t.sourceType, t.sourceId)
        .where(sql`${t.auto} = true and ${t.sourceId} is not null`),
      check('finance_movements_amount_check', sql`${t.amount} >= 0`),
      noVacio('finance_movements', t.date),
      noVacio('finance_movements', t.concept),
      noVacio('finance_movements', t.createdByEmail),
      politicaEmpresa('finance_movements'),
    ],
  )
  .enableRLS();

/** `finance_budgets`: presupuestos anuales. Las líneas siempre se leen y se escriben enteras: jsonb. */
export const financeBudgets = app
  .table(
    'finance_budgets',
    {
      id: idPk(),
      businessId: businessId(),
      name: text('name').notNull(),
      fiscalYear: integer('fiscal_year').notNull(),
      sedeId: ref('sede_id'),
      scenario: text('scenario').$type<BudgetScenario>().notNull().default('base'),
      status: text('status').$type<BudgetStatus>().notNull().default('draft'),
      lines: jsonb('lines').$type<LineaPresupuestoData[]>().notNull().default(sql`'[]'::jsonb`),
      createdByEmail: text('created_by_email').notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('finance_budgets_business_year_sede_idx').on(t.businessId, t.fiscalYear, t.sedeId),
      noVacio('finance_budgets', t.name),
      noVacio('finance_budgets', t.createdByEmail),
      politicaEmpresa('finance_budgets'),
    ],
  )
  .enableRLS();

/** `payment_settlements`: conciliaciones de pagos digitales. */
export const paymentSettlements = app
  .table(
    'payment_settlements',
    {
      id: idPk(),
      businessId: businessId(),
      sedeId: ref('sede_id').notNull(),
      date: text('date').notNull(),
      channel: text('channel').$type<ReconChannel>().notNull(),
      franchise: text('franchise').notNull().default(''),
      key: text('key').notNull(),
      expected: dinero('expected').notNull(),
      tickets: dinero('tickets').notNull().default(0),
      statementAmount: dinero('statement_amount').notNull(),
      commission: dinero('commission').notNull().default(0),
      commissionIva: dinero('commission_iva').notNull().default(0),
      retefuente: dinero('retefuente').notNull().default(0),
      reteIca: dinero('rete_ica').notNull().default(0),
      reteIva: dinero('rete_iva').notNull().default(0),
      difference: dinero('difference').notNull(),
      status: text('status').$type<'reconciled' | 'difference'>().notNull(),
      source: text('source').$type<'manual' | 'csv'>().notNull().default('manual'),
      note: text('note'),
      createdByEmail: text('created_by_email').notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      // Una conciliación por sede, día y canal: un reintento no duplica el asiento.
      uniqueIndex('payment_settlements_sede_date_key_uq').on(t.businessId, t.sedeId, t.date, t.key),
      check('payment_settlements_expected_check', sql`${t.expected} >= 0`),
      check('payment_settlements_tickets_check', sql`${t.tickets} >= 0`),
      check('payment_settlements_statement_check', sql`${t.statementAmount} >= 0`),
      check('payment_settlements_commission_check', sql`${t.commission} >= 0`),
      check('payment_settlements_commission_iva_check', sql`${t.commissionIva} >= 0`),
      check('payment_settlements_retefuente_check', sql`${t.retefuente} >= 0`),
      check('payment_settlements_rete_ica_check', sql`${t.reteIca} >= 0`),
      check('payment_settlements_rete_iva_check', sql`${t.reteIva} >= 0`),
      noVacio('payment_settlements', t.date),
      noVacio('payment_settlements', t.key),
      noVacio('payment_settlements', t.createdByEmail),
      politicaEmpresa('payment_settlements'),
    ],
  )
  .enableRLS();
