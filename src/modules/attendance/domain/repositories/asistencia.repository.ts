import type {
  AsistenciaData,
  ClaveAsistencia,
  FiltroResumenAsistencia,
  ResumenAsistencia,
  TurnoAsistencia,
  ValoresAsistencia,
} from '../asistencia';

export const ASISTENCIA_REPOSITORY = Symbol('AsistenciaRepository');

/** Marcas de asistencia (una por sede, empleado y día) de la empresa activa. */
export interface AsistenciaRepository {
  /** Marcas de la sede en un día, por nombre. */
  listarDelDia(sedeId: string, workDate: string): Promise<AsistenciaData[]>;

  buscar(clave: ClaveAsistencia): Promise<AsistenciaData | null>;

  /** Crea o reemplaza esos valores en la marca de la clave; devuelve la marca resultante. */
  fijar(clave: ClaveAsistencia, valores: ValoresAsistencia): Promise<AsistenciaData>;

  /** Marcas con horas, sumadas por empleado y sede, por nombre. */
  resumir(filtro: FiltroResumenAsistencia): Promise<ResumenAsistencia[]>;

  /** Turnos de esos empleados entre `desde` y `hasta` (YYYY-MM-DD, inclusive), para clasificar horas. */
  listarTurnos(employeeIds: readonly string[], desde: string, hasta: string): Promise<TurnoAsistencia[]>;
}
