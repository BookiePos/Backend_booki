import type {
  CambiosGasto,
  FiltroGastos,
  GastoData,
  GastoParaResultados,
  NuevoGasto,
} from '../finanzas';

export const GASTO_REPOSITORY = Symbol('GastoRepository');

/** Gastos de la empresa activa. */
export interface GastoRepository {
  /** El más reciente primero (fecha, luego creación). */
  listar(filtro: FiltroGastos): Promise<GastoData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<GastoData | null>;

  /**
   * Crea el gasto. El índice único (plantilla, ocurrencia) hace idempotente la
   * generación recurrente.
   * @throws RegistroDuplicadoError si ya había un gasto de esa plantilla y ocurrencia.
   */
  crear(nuevo: NuevoGasto): Promise<GastoData>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: CambiosGasto): Promise<GastoData | null>;

  eliminar(id: string): Promise<void>;

  /**
   * Gastos del rango [desde, hasta] (YYYY-MM-DD, inclusive), con lo mínimo para
   * costearlos. `categoriaId` limita a una categoría.
   */
  listarParaResultados(filtro: {
    desde: string;
    hasta: string;
    sedeIds: readonly string[] | null;
    categoriaId?: string;
  }): Promise<GastoParaResultados[]>;

  /** Montos de los gastos marcados recurrentes en el rango (base de la proyección). */
  listarRecurrentes(filtro: {
    desde: string;
    hasta: string;
    sedeIds: readonly string[] | null;
  }): Promise<{ amount: number }[]>;
}
