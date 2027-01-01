import { sql } from 'drizzle-orm';
import {
  financeAccounts,
  financeBudgets,
  financeCategories,
  financeExpenses,
  financeMovements,
  financePayablePayments,
  financePayables,
  financeReceivableAdjustments,
  financeReceivablePayments,
  financeReceivables,
  financeRecurringExpenses,
  paymentSettlements,
} from '../../../modules/finance/infrastructure/postgres/finance.schema';
import { directo } from '../definir';
import type { Copiador, Verificacion } from '../tipos';
import { cifraPg, mapearConHijas, sumaMongo } from './comun';

/** Entradas − salidas de tesorería: lo que mueve el saldo de las cuentas (el saldo no se guarda). */
const saldoNetoMovimientos: Verificacion = {
  nombre: 'neto de movimientos (entradas − salidas)',
  mongo: (c) =>
    sumaMongo(c, 'finance_movements', { $cond: [{ $eq: ['$direction', 'in'] }, '$amount', { $multiply: [-1, '$amount'] }] }),
  pg: (c) =>
    cifraPg(
      c.tx,
      sql`select coalesce(sum(case when ${financeMovements.direction} = 'in' then ${financeMovements.amount} else -${financeMovements.amount} end), 0) as n
          from ${financeMovements} where ${financeMovements.businessId} = ${c.businessId}`,
    ),
};

/** Σ de los 12 montos mensuales de todas las líneas de todos los presupuestos (viven en jsonb). */
const montosDePresupuestos: Verificacion = {
  nombre: 'suma de montos mensuales de las líneas',
  async mongo(c) {
    const [r] = await c.fuente.agregar(c.base, 'finance_budgets', [
      { $unwind: '$lines' },
      { $unwind: '$lines.monthly' },
      { $group: { _id: null, s: { $sum: '$lines.monthly' } } },
    ]);
    return Number(r?.s ?? 0);
  },
  pg: (c) =>
    cifraPg(
      c.tx,
      sql`select coalesce(sum(m::numeric), 0) as n
          from ${financeBudgets} b, jsonb_array_elements(b.lines) l, jsonb_array_elements_text(l->'monthly') m
          where b.business_id = ${c.businessId}`,
    ),
};

const conteoLineasPresupuesto: Verificacion = {
  nombre: 'conteo de líneas (jsonb)',
  async mongo(c) {
    const [r] = await c.fuente.agregar(c.base, 'finance_budgets', [
      { $group: { _id: null, s: { $sum: { $size: { $ifNull: ['$lines', []] } } } } },
    ]);
    return Number(r?.s ?? 0);
  },
  pg: (c) =>
    cifraPg(
      c.tx,
      sql`select coalesce(sum(jsonb_array_length(b.lines)), 0) as n from ${financeBudgets} b where b.business_id = ${c.businessId}`,
    ),
};

/**
 * finance: categorías, gastos (y plantillas recurrentes), cuentas por pagar y por cobrar
 * (con abonos y descuentos de cartera), tesorería (cuentas y movimientos), presupuestos y
 * conciliaciones de pagos. Montos tal cual: ni redondeo ni recálculo.
 */
export const copiadoresFinanzas: Copiador[] = [
  directo({ nombre: 'finance_categories', alcance: 'empresa', coleccion: 'finance_categories', tabla: financeCategories }),
  directo({
    nombre: 'finance_expenses',
    alcance: 'empresa',
    coleccion: 'finance_expenses',
    tabla: financeExpenses,
    sumas: ['amount', 'taxAmount', 'withholdingAmount'],
  }),
  directo({
    nombre: 'finance_recurring_expenses',
    alcance: 'empresa',
    coleccion: 'finance_recurring_expenses',
    tabla: financeRecurringExpenses,
    sumas: ['amount', 'taxAmount'],
  }),
  {
    nombre: 'finance_payables',
    alcance: 'empresa',
    coleccion: 'finance_payables',
    tabla: financePayables,
    sumas: ['amount', 'paidAmount'],
    hijas: [{ tabla: financePayablePayments, arreglo: 'payments', sumas: ['amount'] }],
    mapear: (doc, ctx) =>
      mapearConHijas(financePayables, doc, ctx, [
        { tabla: financePayablePayments, arreglo: 'payments', fk: 'payableId', etiqueta: 'abono-pagar' },
      ]),
  },
  {
    nombre: 'finance_receivables',
    alcance: 'empresa',
    coleccion: 'finance_receivables',
    tabla: financeReceivables,
    sumas: ['amount', 'paidAmount'],
    hijas: [
      { tabla: financeReceivablePayments, arreglo: 'payments', sumas: ['amount'] },
      { tabla: financeReceivableAdjustments, arreglo: 'ajustes', sumas: ['amount'] },
    ],
    mapear: (doc, ctx) =>
      mapearConHijas(financeReceivables, doc, ctx, [
        { tabla: financeReceivablePayments, arreglo: 'payments', fk: 'receivableId', etiqueta: 'abono-cobrar' },
        { tabla: financeReceivableAdjustments, arreglo: 'ajustes', fk: 'receivableId', etiqueta: 'ajuste-cobrar' },
      ]),
  },
  directo({
    nombre: 'finance_accounts',
    alcance: 'empresa',
    coleccion: 'finance_accounts',
    tabla: financeAccounts,
    sumas: ['openingBalance', 'lastReconciledBalance'],
  }),
  directo({
    nombre: 'finance_movements',
    alcance: 'empresa',
    coleccion: 'finance_movements',
    tabla: financeMovements,
    sumas: ['amount'],
    verificaciones: [saldoNetoMovimientos],
  }),
  directo({
    nombre: 'finance_budgets',
    alcance: 'empresa',
    coleccion: 'finance_budgets',
    tabla: financeBudgets,
    verificaciones: [conteoLineasPresupuesto, montosDePresupuestos],
  }),
  directo({
    nombre: 'payment_settlements',
    alcance: 'empresa',
    coleccion: 'payment_settlements',
    tabla: paymentSettlements,
    sumas: ['expected', 'tickets', 'statementAmount', 'commission', 'commissionIva', 'retefuente', 'reteIca', 'reteIva', 'difference'],
  }),
];
