import type {
  BusinessPlan,
  BusinessStatus,
  BusinessType,
} from './control.constants';
import type { BusinessAddOns } from './plans';

/**
 * Empresa (tenant) tal como la ve el dominio: tipos planos, sin documentos de
 * Mongoose ni ObjectId. `id` es el identificador de la empresa en texto.
 */
export interface BusinessRecord {
  id: string;
  name: string;
  nit?: string;
  plan: BusinessPlan;
  tipoNegocio: BusinessType;
  status: BusinessStatus;
  trialEndsAt?: Date;
  /** Base de datos operativa de la empresa (`biz_<id>`). */
  dbName: string;
  ownerEmail: string;
  addOns?: BusinessAddOns;
  docsThisMonth?: number;
  docsPeriod?: string;
  docCredits?: number;
  docCreditPayments?: string[];
  scansThisMonth?: number;
  scansPeriod?: string;
  createdAt?: Date;
}

/** Datos para dar de alta una empresa; el repositorio asigna `id` y `dbName`. */
export interface NewBusiness {
  name: string;
  nit?: string;
  plan: BusinessPlan;
  tipoNegocio: BusinessType;
  status: BusinessStatus;
  trialEndsAt?: Date;
  ownerEmail: string;
}

/** Campos de la empresa que puede cambiar la facturación. */
export interface BusinessPlanPatch {
  plan?: BusinessPlan;
  addOns?: BusinessAddOns;
  status?: BusinessStatus;
}

/** Vínculo email/username → empresa del directorio global. */
export interface DirectoryEntry {
  id: string;
  email: string;
  username?: string;
  businessId: string;
  dbName: string;
}

/** Solicitud de recuperación de contraseña (solo guarda el hash del token). */
export interface PasswordResetRecord {
  id: string;
  email: string;
  businessId: string;
  dbName: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt?: Date;
  createdAt?: Date;
}

export type NewPasswordReset = Omit<
  PasswordResetRecord,
  'id' | 'usedAt' | 'createdAt'
>;

export type TipoRegistroPendiente = 'confirmacion' | 'aviso';

/** Alta de empresa que espera la confirmación del correo. */
export interface RegistroPendienteRecord {
  id: string;
  email: string;
  tipo: TipoRegistroPendiente;
  tokenHash?: string;
  /** Datos del formulario de registro, sin la contraseña. */
  datos?: Record<string, unknown>;
  passwordHash?: string;
  expiresAt: Date;
  ultimoEnvioAt?: Date;
  envios?: number;
  envioDiaInicio?: Date;
  intentosFallidos?: number;
  consumiendoAt?: Date;
}
