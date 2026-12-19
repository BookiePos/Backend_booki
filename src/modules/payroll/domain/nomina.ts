import type { LiquidacionBreakdown } from './liquidacion-calc';
import type { TipoNovedad } from './novedades-calc';
import type { PayrollBreakdown } from './payroll-calc';
import type { DeductionSource, DeductionStatus, LiquidacionEstado } from './nomina.constants';
import type { DestinoCesantias, EstadoPagoPrestacion, TipoPrestacion } from './pago-prestacion';
import type { PayrollSettingsData } from './payroll.constants';

/**
 * Tipos planos de la nómina (sin Mongoose ni ObjectId). Los repositorios
 * entregan y reciben esto, con las referencias (`sedeId`, `appliedRunId`) como
 * cadena y `id`/`_id` como cadena (`_id` es el alias legado que lee el contrato
 * HTTP). Qué base los guarda es asunto de la infraestructura.
 */

interface ConId {
  id: string;
  _id: string;
  createdAt?: Date;
  updatedAt?: Date;
}

// ── Parámetros ──────────────────────────────────────────────────────────────

/** Expediente de parámetros de nómina de la empresa. */
export type ParametrosNominaData = PayrollSettingsData & ConId;

// ── Corridas ────────────────────────────────────────────────────────────────

export interface DeduccionDetalle {
  concept: string;
  amount: number;
  source?: string;
}

/** Colilla de un empleado dentro de una corrida. */
export interface ColillaData {
  employeeId: string;
  employeeName: string;
  docNumber?: string;
  positionName?: string;
  sedeId?: string;
  salarioBase: number;
  salaryType: string;
  arlRiskLevel?: string;
  diasTrabajados: number;
  breakdown: PayrollBreakdown;
  otrasDeduccionesDetalle: DeduccionDetalle[];
  pagadoQuincena?: number;
  totalDevengado: number;
  totalDeducciones: number;
  netoPagar: number;
  costoEmpleador: number;
  alertas?: string[];
}

export interface TotalesCorrida {
  devengado: number;
  deducciones: number;
  neto: number;
  aportes: number;
  provisiones: number;
  costo: number;
}

/** Medio y fecha real del pago declarado de una corrida. */
export interface PagoCorrida {
  medio: string;
  fecha: string;
  declaradoPor?: string;
  declaradoEn?: Date;
}

export interface CorridaData extends ConId {
  period: string;
  label?: string;
  /** `null` en las consolidadas (`coverage: 'all'`). */
  sedeId?: string | null;
  coverage: string;
  status: string;
  closedAt?: Date;
  pago?: PagoCorrida;
  slips: ColillaData[];
  totals: TotalesCorrida;
  createdByEmail?: string;
}

/** Una corrida sin sus colillas (listados y consultas que no las necesitan). */
export type CorridaResumenData = Omit<CorridaData, 'slips'>;

export interface NuevaCorrida {
  period: string;
  label?: string;
  coverage: string;
  sedeId: string | null;
  status: 'borrador';
  slips: ColillaData[];
  totals: TotalesCorrida;
  createdByEmail?: string;
}

/** Colillas de un empleado en las corridas de ciertos meses. */
export interface ColillasDeEmpleado {
  period: string;
  slips: ColillaData[];
}

export interface FiltroColillasDeEmpleado {
  employeeId: string;
  periodos: readonly string[];
  estados: readonly string[];
}

// ── Deducciones ─────────────────────────────────────────────────────────────

export interface DeduccionData extends ConId {
  employeeId: string;
  employeeName: string;
  docNumber?: string;
  sedeId?: string;
  concept: string;
  amount: number;
  date: string;
  status: DeductionStatus;
  source: DeductionSource;
  sourceId?: string;
  sourceIdAnulado?: string;
  note?: string;
  createdByEmail?: string;
  approvedByEmail?: string;
  appliedRunId?: string;
  appliedPeriod?: string;
}

export interface NuevaDeduccion {
  employeeId: string;
  employeeName: string;
  docNumber?: string;
  sedeId?: string;
  concept: string;
  amount: number;
  date: string;
  status: DeductionStatus;
  source: DeductionSource;
  sourceId?: string;
  note?: string;
  createdByEmail?: string;
}

export type CambiosDeduccion = Partial<Pick<DeduccionData, 'status' | 'approvedByEmail' | 'note'>>;

export interface FiltroDeducciones {
  /** `null`/ausente = todas las sedes. */
  sedeIds?: readonly string[] | null;
  employeeId?: string;
  status?: DeductionStatus;
}

/** El saldo a cargo que el cierre de una corrida deja para la nómina siguiente. */
export interface NuevoArrastre {
  /** Corrida de origen (queda como `sourceId`). */
  corridaId: string;
  employeeId: string;
  employeeName: string;
  docNumber?: string;
  sedeId?: string;
  concept: string;
  amount: number;
  date: string;
  note: string;
  createdByEmail?: string;
}

// ── Novedades ───────────────────────────────────────────────────────────────

export interface NovedadData extends ConId {
  employeeId: string;
  employeeName?: string;
  sedeId?: string;
  tipo: TipoNovedad;
  fechaInicio: string;
  fechaFin: string;
  diasPreviosProrroga?: number;
  diasHabiles?: number;
  salarioPromedio?: number;
  observacion?: string;
  estado: 'activa' | 'anulada';
  creadaPor?: string;
  anuladaPor?: string;
  anuladaEn?: Date;
}

export type NuevaNovedad = Omit<
  NovedadData,
  'id' | '_id' | 'createdAt' | 'updatedAt' | 'anuladaPor' | 'anuladaEn'
>;

export interface FiltroNovedades {
  /** Empleados a los que se limita (alcance por sede o filtro). `undefined` = sin límite. */
  employeeIds?: readonly string[];
  /** Solo las que empiezan en o antes de esta fecha… */
  fechaInicioHasta?: string;
  /** …y terminan en o después de esta (las que tocan un mes). */
  fechaFinDesde?: string;
}

// ── Liquidaciones de retiro ─────────────────────────────────────────────────

export interface LiquidacionData extends ConId {
  employeeId: string;
  employeeName?: string;
  sedeId?: string;
  fechaInicio: string;
  fechaRetiro: string;
  motivo: string;
  contractType?: string;
  salarioBase: number;
  salaryType: string;
  breakdown: LiquidacionBreakdown;
  estado: LiquidacionEstado;
  pago?: { medio: string; fecha: string };
  creadaPor?: string;
  aprobadaPor?: string;
  aprobadaEn?: Date;
  anuladaPor?: string;
  anuladaEn?: Date;
}

export type NuevaLiquidacion = Omit<
  LiquidacionData,
  'id' | '_id' | 'createdAt' | 'updatedAt' | 'pago' | 'aprobadaPor' | 'aprobadaEn' | 'anuladaPor' | 'anuladaEn'
>;

/** El empleado ya tiene una liquidación aprobada (índice único parcial). */
export class LiquidacionAprobadaDuplicadaError extends Error {
  constructor() {
    super('El empleado ya tiene una liquidación aprobada.');
    this.name = 'LiquidacionAprobadaDuplicadaError';
  }
}

// ── Quincenas ───────────────────────────────────────────────────────────────

export interface LineaQuincenaData {
  employeeId: string;
  employeeName?: string;
  sedeId?: string;
  dias: number;
  sueldo: number;
  auxilioTransporte: number;
  recargos: number;
  horasExtra: number;
  salud: number;
  pension: number;
  fsp: number;
  neto: number;
}

export interface QuincenaData extends ConId {
  period: string;
  coverage: string;
  sedeId?: string | null;
  estado: 'pagada' | 'anulada';
  pago: { medio: string; fecha: string };
  lineas: LineaQuincenaData[];
  total: number;
  registradaPor?: string;
  anuladaPor?: string;
  anuladaEn?: Date;
  motivoAnulacion?: string;
}

export interface NuevaQuincena {
  period: string;
  coverage: string;
  /** `null` si la cobertura es toda la empresa. */
  sedeId: string | null;
  estado: 'pagada';
  pago: { medio: string; fecha: string };
  lineas: LineaQuincenaData[];
  total: number;
  registradaPor?: string;
}

/** Ya se pagó la primera quincena de uno de esos trabajadores en el mes (índice único parcial). */
export class QuincenaDuplicadaError extends Error {
  constructor() {
    super('Ya hay una primera quincena pagada para uno de esos trabajadores.');
    this.name = 'QuincenaDuplicadaError';
  }
}

// ── Pagos de prestaciones ───────────────────────────────────────────────────

export interface PagoPrestacionData extends ConId {
  employeeId: string;
  employeeName?: string;
  sedeId?: string;
  tipo: TipoPrestacion;
  monto: number;
  retencionFuente: number;
  periodoDesde: string;
  periodoHasta: string;
  dias: number;
  pago: { medio: string; fecha: string };
  destino?: DestinoCesantias;
  fondo?: string;
  observacion?: string;
  estado: EstadoPagoPrestacion;
  registradoPor?: string;
  anuladoPor?: string;
  anuladoEn?: Date;
  motivoAnulacion?: string;
}

export type NuevoPagoPrestacion = Omit<
  PagoPrestacionData,
  'id' | '_id' | 'createdAt' | 'updatedAt' | 'anuladoPor' | 'anuladoEn' | 'motivoAnulacion'
>;

/** Ya hay un pago vivo de ese trabajador, prestación y tramo (índice único parcial). */
export class PagoPrestacionDuplicadoError extends Error {
  constructor() {
    super('Ya hay un pago registrado para ese trabajador, prestación y periodo.');
    this.name = 'PagoPrestacionDuplicadoError';
  }
}

export interface FiltroPagosPrestaciones {
  /** Empleados a los que se limita (alcance por sede o filtro). `undefined` = sin límite. */
  employeeIds?: readonly string[];
  /** Año (YYYY) de la fecha del pago. */
  anio?: string;
  incluirAnulados?: boolean;
}
