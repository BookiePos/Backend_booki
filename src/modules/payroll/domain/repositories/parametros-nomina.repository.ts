import type { ParametrosNominaData } from '../nomina';
import type { PayrollSettingsData } from '../payroll.constants';

export const PARAMETROS_NOMINA_REPOSITORY = Symbol('ParametrosNominaRepository');

/** Expediente de parámetros de nómina de la empresa activa (uno solo). */
export interface ParametrosNominaRepository {
  /** `null` si todavía no se creó. */
  obtener(): Promise<ParametrosNominaData | null>;

  crear(datos: PayrollSettingsData): Promise<ParametrosNominaData>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: Partial<PayrollSettingsData>): Promise<ParametrosNominaData | null>;
}
