import type {
  AccountType,
  ArlRiskLevel,
  ContractType,
  DocStatus,
  EmpDocType,
  EmployeeStatus,
  Gender,
  SalaryType,
} from './employees.constants';

/**
 * Tipos planos del empleado y del cargo (sin Mongoose ni ObjectId). Los
 * repositorios entregan y reciben esto; qué base los guarda es asunto de la
 * infraestructura.
 */

/** Documento/certificado del expediente. */
export interface DocumentoLegalData {
  type: string;
  number?: string;
  issueDate?: string;
  expiryDate?: string;
  status: DocStatus;
  note?: string;
}

/** Empleado tal como lo ve el negocio (referencias como cadena). */
export interface EmpleadoData {
  id: string;
  /** Alias legado de `id` que lee el contrato HTTP. */
  _id: string;
  docType: EmpDocType;
  docNumber: string;
  firstName: string;
  lastName: string;
  birthDate?: string;
  gender?: Gender;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  positionId?: string;
  positionName?: string;
  sedeId?: string;
  contractType: ContractType;
  hireDate?: string;
  endDate?: string;
  salary?: number;
  salaryType?: SalaryType;
  workSchedule?: string;
  eps?: string;
  afp?: string;
  arl?: string;
  arlRiskLevel?: ArlRiskLevel;
  compensationFund?: string;
  severanceFund?: string;
  bank?: string;
  accountType?: AccountType;
  accountNumber?: string;
  documents: DocumentoLegalData[];
  status: EmployeeStatus;
  terminationDate?: string;
  terminationReason?: string;
  userId?: string;
  notes?: string;
  secondLastName?: string;
  otherNames?: string;
  docTypeDian?: string;
  tipoTrabajador?: string;
  subTipoTrabajador?: string;
  altoRiesgoPension?: boolean;
  tipoContratoDian?: string;
  municipioDaneTrabajo?: string;
  direccionTrabajo?: string;
  medioPago?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * Cambios de un empleado: `undefined` = no tocar, `null` = quitar el campo.
 * Las referencias (`positionId`, `sedeId`) van como cadena.
 */
export type CambiosEmpleado = {
  [K in keyof Omit<EmpleadoData, 'id' | '_id' | 'createdAt' | 'updatedAt'>]?: EmpleadoData[K] | null;
};

/** Selector liviano del POS. */
export interface EmpleadoResumen {
  _id: string;
  firstName: string;
  lastName: string;
  docNumber: string;
}

/** Ya hay un empleado con ese tipo y número de documento. */
export class EmpleadoDuplicadoError extends Error {
  constructor(
    readonly docType: string,
    readonly docNumber: string,
  ) {
    super(`Ya existe un empleado con el documento ${docType} ${docNumber}`);
    this.name = 'EmpleadoDuplicadoError';
  }
}

/** Cargo / puesto de trabajo. */
export interface CargoData {
  id: string;
  _id: string;
  name: string;
  description?: string;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface NuevoCargo {
  name: string;
  description?: string;
  active?: boolean;
}

export type CambiosCargo = {
  [K in keyof Omit<CargoData, 'id' | '_id' | 'createdAt' | 'updatedAt'>]?: CargoData[K] | null;
};

/** Ya hay un cargo con ese nombre. */
export class CargoDuplicadoError extends Error {
  constructor() {
    super('El cargo ya existe');
    this.name = 'CargoDuplicadoError';
  }
}
