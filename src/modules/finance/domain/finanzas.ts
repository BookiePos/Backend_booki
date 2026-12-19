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
} from './finance.constants';
import type { ReconChannel } from './payment-reconciliation';

/**
 * Tipos planos de finanzas (sin Mongoose ni ObjectId). Los repositorios
 * entregan y reciben esto; qué base los guarda es asunto de la infraestructura.
 * Todos los ids y referencias viajan como cadena. `_id` es el alias legado de
 * `id` que sigue leyendo el contrato HTTP.
 */

interface Registro {
  id: string;
  _id: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Lo que se envía para crear: sin lo que pone la base. */
export type Nuevo<T extends Registro> = Omit<T, 'id' | '_id' | 'createdAt' | 'updatedAt'>;

/** Un registro único (índice de idempotencia) ya existía. */
export class RegistroDuplicadoError extends Error {
  constructor(mensaje = 'El registro ya existe') {
    super(mensaje);
    this.name = 'RegistroDuplicadoError';
  }
}

// ── Categorías ──────────────────────────────────────────────────────────────

export interface CategoriaFinanzasData extends Registro {
  name: string;
  kind: CategoryKind;
  accountCode?: string;
  system: boolean;
  autoSource?: CategoryAutoSource | null;
  active: boolean;
}
export type NuevaCategoriaFinanzas = Nuevo<CategoriaFinanzasData>;
export type CambiosCategoriaFinanzas = Partial<
  Pick<CategoriaFinanzasData, 'name' | 'accountCode' | 'active' | 'kind'>
>;

// ── Gastos ──────────────────────────────────────────────────────────────────

export interface GastoData extends Registro {
  sedeId: string;
  categoryId: string;
  /** Snapshot del nombre de la categoría al momento del gasto. */
  categoryName: string;
  concept: string;
  amount: number;
  taxAmount: number;
  withholdingAmount: number;
  /** YYYY-MM-DD. */
  date: string;
  status: ExpenseStatus;
  paymentMethod?: FinancePaymentMethod;
  supplierId?: string;
  supplierName?: string;
  recurring: boolean;
  recurringTemplateId?: string | null;
  recurringPeriod?: string | null;
  note?: string;
  createdByEmail: string;
}
export type NuevoGasto = Omit<
  Nuevo<GastoData>,
  'taxAmount' | 'withholdingAmount' | 'recurring' | 'status'
> &
  Partial<Pick<GastoData, 'taxAmount' | 'withholdingAmount' | 'recurring' | 'status'>>;
/** `null` en `supplierId` lo quita del gasto. */
export type CambiosGasto = Partial<
  Omit<Nuevo<GastoData>, 'supplierId' | 'sedeId' | 'createdByEmail'>
> & { supplierId?: string | null };

/** Lo que el P&L y los KPIs leen de cada gasto. */
export type GastoParaResultados = Pick<
  GastoData,
  'id' | 'sedeId' | 'categoryId' | 'categoryName' | 'date' | 'amount' | 'taxAmount'
>;

export interface FiltroGastos {
  /** `null`/ausente = sin filtro de sede. */
  sedeIds?: readonly string[] | null;
  desde?: string;
  hasta?: string;
  estado?: ExpenseStatus;
}

// ── Gastos recurrentes (plantillas) ─────────────────────────────────────────

export interface GastoRecurrenteData extends Registro {
  sedeId: string;
  categoryId: string;
  categoryName: string;
  concept: string;
  amount: number;
  taxAmount: number;
  frequency: RecurrenceFrequency;
  dayOfMonth: number;
  startDate: string;
  endDate?: string | null;
  defaultStatus: ExpenseStatus;
  paymentMethod?: FinancePaymentMethod;
  supplierId?: string;
  supplierName?: string;
  note?: string;
  active: boolean;
  autoGenerate: boolean;
  lastGeneratedDate?: string | null;
  createdByEmail: string;
}
export type NuevoGastoRecurrente = Nuevo<GastoRecurrenteData>;
export type CambiosGastoRecurrente = Partial<
  Omit<Nuevo<GastoRecurrenteData>, 'supplierId' | 'sedeId' | 'createdByEmail'>
> & { supplierId?: string | null };

// ── Cuentas por pagar y por cobrar ──────────────────────────────────────────

/** Abono embebido en una cuenta por pagar o por cobrar. */
export interface AbonoData {
  /** YYYY-MM-DD. */
  date: string;
  amount: number;
  method?: FinancePaymentMethod;
  note?: string;
  userEmail: string;
}

export interface CuentaPagarData extends Registro {
  sedeId: string;
  supplierId?: string;
  supplierName: string;
  categoryId?: string;
  docNumber?: string;
  issueDate: string;
  dueDate: string;
  amount: number;
  paidAmount: number;
  status: PayableStatus;
  payments: AbonoData[];
  note?: string;
  createdByEmail: string;
}
export type NuevaCuentaPagar = Nuevo<CuentaPagarData>;

export interface CuentaCobrarData extends Registro {
  sedeId: string;
  customerId?: string;
  customerName: string;
  customerDoc?: string;
  customerPhone?: string;
  saleId?: string | null;
  docNumber?: string;
  issueDate: string;
  dueDate: string;
  amount: number;
  paidAmount: number;
  status: ReceivableStatus;
  payments: AbonoData[];
  ajustes: { date: string; amount: number; returnId: string; motivo: string; userEmail: string }[];
  note?: string;
  createdByEmail: string;
}
/** Un descuento a la cartera (devolución, rebaja o descuento sin referencia). */
export type AjusteCartera = CuentaCobrarData['ajustes'][number];

export type NuevaCuentaCobrar = Omit<Nuevo<CuentaCobrarData>, 'ajustes'> & {
  ajustes?: CuentaCobrarData['ajustes'];
};

/** Lo que la cartera y el flujo de caja leen de una cuenta viva. */
export type CuentaViva = Pick<CuentaPagarData, 'id' | 'amount' | 'paidAmount' | 'dueDate'>;

/**
 * Abono atómico: solo casa si la cuenta sigue sin anular y con el mismo
 * `paidAmount` que se leyó. `null` = no casó (se anuló o entró otro abono).
 */
export interface AbonoCondicionado {
  /** Lo abonado cuando se leyó la cuenta. */
  paidAmountLeido: number;
  abono: AbonoData;
  /** Estado que le corresponde con el abono ya sumado. */
  estado: PayableStatus | ReceivableStatus;
}

// ── Tesorería ───────────────────────────────────────────────────────────────

export interface CuentaTesoreriaData extends Registro {
  sedeId?: string | null;
  name: string;
  type: AccountType;
  openingBalance: number;
  active: boolean;
  autoMethods: AccountAutoKey[];
  note?: string;
  lastReconciledDate?: string | null;
  lastReconciledBalance?: number | null;
  lastReconciledAt?: Date | null;
}
export type NuevaCuentaTesoreria = Nuevo<CuentaTesoreriaData>;
export type CambiosCuentaTesoreria = Partial<
  Pick<
    CuentaTesoreriaData,
    | 'name'
    | 'autoMethods'
    | 'active'
    | 'note'
    | 'lastReconciledDate'
    | 'lastReconciledBalance'
    | 'lastReconciledAt'
  >
>;

export interface MovimientoTesoreriaData extends Registro {
  accountId: string;
  sedeId?: string | null;
  date: string;
  direction: MovementDirection;
  amount: number;
  categoryId?: string;
  concept: string;
  reconciled: boolean;
  sourceType: MovementSource;
  sourceId?: string | null;
  auto: boolean;
  createdByEmail: string;
}
export type NuevoMovimientoTesoreria = Omit<
  Nuevo<MovimientoTesoreriaData>,
  'reconciled' | 'sourceType' | 'auto'
> &
  Partial<Pick<MovimientoTesoreriaData, 'reconciled' | 'sourceType' | 'auto'>>;

/** Lo que el saldo y el cuadre leen de cada movimiento. */
export type MovimientoParaSaldo = Pick<MovimientoTesoreriaData, 'direction' | 'amount' | 'reconciled'>;

// ── Presupuestos ────────────────────────────────────────────────────────────

export interface LineaPresupuestoData {
  categoryId: string;
  categoryName: string;
  kind: CategoryKind;
  /** 12 montos enteros. */
  monthly: number[];
}

export interface PresupuestoData extends Registro {
  name: string;
  fiscalYear: number;
  sedeId?: string | null;
  scenario: BudgetScenario;
  status: BudgetStatus;
  lines: LineaPresupuestoData[];
  createdByEmail: string;
}
export type NuevoPresupuesto = Nuevo<PresupuestoData>;
export type CambiosPresupuesto = Partial<Pick<PresupuestoData, 'name' | 'scenario' | 'status' | 'lines'>>;

// ── Conciliación de pagos digitales ─────────────────────────────────────────

export interface ConciliacionPagoData extends Registro {
  sedeId: string;
  date: string;
  channel: ReconChannel;
  franchise: string;
  key: string;
  expected: number;
  tickets: number;
  statementAmount: number;
  commission: number;
  commissionIva: number;
  retefuente: number;
  reteIca: number;
  reteIva: number;
  difference: number;
  status: 'reconciled' | 'difference';
  source: 'manual' | 'csv';
  note?: string;
  createdByEmail: string;
}
export type NuevaConciliacionPago = Nuevo<ConciliacionPagoData>;
