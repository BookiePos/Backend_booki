import type {
  CambiosGastoRecurrente,
  GastoRecurrenteData,
  NuevoGastoRecurrente,
} from '../finanzas';

export const GASTO_RECURRENTE_REPOSITORY = Symbol('GastoRecurrenteRepository');

/** Plantillas de gastos recurrentes de la empresa activa. */
export interface GastoRecurrenteRepository {
  /** Activas primero y por concepto. */
  listar(filtro: { sedeIds?: readonly string[] | null; activa?: boolean }): Promise<GastoRecurrenteData[]>;

  /** Plantillas activas (solo las de `autoGenerate` si `soloAutomaticas`), dentro de las sedes dadas. */
  listarActivas(filtro: {
    soloAutomaticas?: boolean;
    sedeIds?: readonly string[] | null;
  }): Promise<GastoRecurrenteData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<GastoRecurrenteData | null>;

  crear(nueva: NuevoGastoRecurrente): Promise<GastoRecurrenteData>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: CambiosGastoRecurrente & { lastGeneratedDate?: string | null }): Promise<GastoRecurrenteData | null>;

  eliminar(id: string): Promise<void>;
}
