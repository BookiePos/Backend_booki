import type { AccountType } from './ledger.constants';

/**
 * El libro contable en tipos planos (sin Mongoose ni ObjectId). Los
 * repositorios entregan y reciben esto; qué base lo guarda es asunto de la
 * infraestructura.
 */

/** Un renglón del asiento: cae sobre una cuenta por el débito o el crédito. Montos en COP entero. */
export interface RenglonAsiento {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  sedeId?: string;
  memo?: string;
}

/** Un asiento guardado. Inmutable salvo el puntero `reversedBy`. */
export interface AsientoData {
  id: string;
  /**
   * Alias legado de `id`: las respuestas HTTP y varios módulos siguen leyendo
   * `_id`. Desaparece cuando se retire el contrato viejo.
   */
  _id: string;
  /** Consecutivo legible (AS-000001). */
  number: string;
  date: string;
  sourceType: string;
  sourceId?: string;
  memo?: string;
  lines: RenglonAsiento[];
  totalDebit: number;
  totalCredit: number;
  /** Si es un contra-asiento, el id del asiento que reversa. */
  reversalOf: string | null;
  /** Si ya fue reversado, el id del contra-asiento. */
  reversedBy: string | null;
  createdByEmail?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Lo que se registra: el id y el consecutivo los pone el repositorio. */
export interface NuevoAsiento {
  date: string;
  sourceType: string;
  sourceId?: string;
  memo?: string;
  lines: RenglonAsiento[];
  totalDebit: number;
  totalCredit: number;
  createdByEmail?: string;
}

export interface FiltroAsientos {
  from?: string;
  to?: string;
  sourceType?: string;
  accountCode?: string;
  limit: number;
  /**
   * Solo asientos cuyos renglones caen TODOS en estas sedes. Sin ids válidos
   * devuelve [] sin consultar.
   */
  sedeIds?: readonly string[];
}

export interface FiltroTotalesPorCuenta {
  from?: string;
  to?: string;
  sedeId?: string;
  /** Orígenes que no cuentan. */
  excluirOrigenes?: readonly string[];
}

export interface TotalCuenta {
  code: string;
  debit: number;
  credit: number;
}

export interface TotalCuentaSede extends TotalCuenta {
  /** `null` = renglón sin sede (nivel empresa). */
  sedeId: string | null;
}

/** Cuenta del plan contable. */
export interface CuentaContable {
  id: string;
  /** Alias legado de `id` (ver `AsientoData._id`). */
  _id: string;
  code: string;
  name: string;
  type: AccountType;
  system: boolean;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface NuevaCuentaContable {
  code: string;
  name: string;
  type: AccountType;
  system: boolean;
  active: boolean;
}

/** Cuenta del plan base que debe existir. */
export interface CuentaSemilla {
  code: string;
  name: string;
  type: AccountType;
}

/** Asiento que el sistema no pudo escribir (o reversar) y quedó por conciliar. */
export interface PendienteConciliacion {
  id: string;
  /** Alias legado de `id` (ver `AsientoData._id`). */
  _id: string;
  sourceType: string;
  sourceId: string;
  operacion: 'post' | 'reverse';
  error: string;
  intentos: number;
  ultimoFallo: Date;
  resuelto: boolean;
  resueltoEn?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Ya hay un asiento VIVO con ese origen (índice único `origen_vivo_unico`). */
export class OrigenVivoDuplicadoError extends Error {
  constructor(readonly causa?: unknown) {
    super('Ya hay un asiento vivo con ese origen');
  }
}

/** Ese asiento ya tiene su contra-asiento (índice único `una_reversa_por_asiento`). */
export class AsientoYaReversadoError extends Error {
  constructor() {
    super('Este asiento ya fue reversado');
  }
}
