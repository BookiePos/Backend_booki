import type {
  BusinessPlanPatch,
  BusinessRecord,
  NewBusiness,
} from '../business';

export const BUSINESS_REPOSITORY = Symbol('BusinessRepository');

/**
 * Persistencia de empresas (control-plane). Los contadores de cupo son
 * operaciones ATÓMICAS: cada método condicionado devuelve `true` solo si
 * reclamó el cupo, para que dos peticiones simultáneas no pasen ambas por el
 * último.
 */
export interface BusinessRepository {
  /** Crea la empresa; el repositorio asigna `id` y deriva `dbName` de él. */
  create(input: NewBusiness): Promise<BusinessRecord>;
  /** Borra una empresa (compensación de un alta que no terminó). */
  deleteById(id: string): Promise<void>;
  findById(id: string): Promise<BusinessRecord | null>;
  /** Empresas operativas (trial o activas). */
  listActive(): Promise<BusinessRecord[]>;
  existsByNit(nit: string): Promise<boolean>;
  /** Aplica solo los campos provistos; `null` si la empresa no existe. */
  updatePlan(id: string, patch: BusinessPlanPatch): Promise<BusinessRecord | null>;

  /**
   * Suma créditos de un pago, idempotente por `paymentId`: la suma y el
   * registro del pago van en la misma operación y un pago ya acreditado no
   * vuelve a sumar.
   */
  addDocCredits(id: string, docs: number, paymentId: string): Promise<void>;

  /** Reinicia el contador de documentos si cambió el mes (idempotente). */
  resetDocsPeriodIfChanged(id: string, period: string): Promise<void>;
  /** Reclama un documento del cupo mensual `base`. */
  takeMonthlyDocument(id: string, base: number): Promise<boolean>;
  /** Reclama un crédito comprado (cuenta también como documento del mes). */
  takeDocCredit(id: string): Promise<boolean>;
  /** Devuelve un crédito comprado y descuenta el uso del mes sin bajar de 0. */
  refundDocCredit(id: string, period: string): Promise<void>;
  /** Devuelve un documento del cupo mensual si seguimos en el mismo mes. */
  refundMonthlyDocument(id: string, period: string): Promise<void>;

  /** Reinicia el contador de lecturas por foto si cambió el mes. */
  resetScansPeriodIfChanged(id: string, period: string): Promise<void>;
  /** Reclama una lectura del cupo mensual `base`. */
  takeScan(id: string, base: number): Promise<boolean>;
}
