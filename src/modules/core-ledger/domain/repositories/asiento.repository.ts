import type {
  AsientoData,
  FiltroAsientos,
  FiltroTotalesPorCuenta,
  NuevoAsiento,
  RenglonAsiento,
  TotalCuenta,
  TotalCuentaSede,
} from '../asiento';

export const ASIENTO_REPOSITORY = Symbol('AsientoRepository');

/**
 * Libro diario de la empresa activa. A propósito NO hay actualizar ni borrar
 * asientos, y no se deben añadir: un asiento se corrige con un contra-asiento
 * (`reversar`). El único puntero que se mueve es `reversedBy` del original.
 */
export interface AsientoRepository {
  /**
   * Registra un asiento nuevo con el siguiente consecutivo AS-n, tomado de un
   * contador atómico por empresa.
   * @throws OrigenVivoDuplicadoError si ya hay un asiento vivo con ese origen.
   */
  registrar(asiento: NuevoAsiento): Promise<AsientoData>;

  /**
   * Registra el contra-asiento de `originalId` y marca al original como
   * reversado. Si ya existía uno, repara el puntero del original (por si la
   * reversa anterior murió a medias) y lanza.
   * @throws AsientoYaReversadoError si el original ya tiene contra-asiento.
   */
  reversar(originalId: string, contra: NuevoAsiento): Promise<AsientoData>;

  buscarPorId(id: string): Promise<AsientoData | null>;

  /** Asiento VIVO de un origen: original y sin reversar. */
  buscarVivoPorOrigen(sourceType: string, sourceId: string): Promise<AsientoData | null>;

  /** Del más reciente al más antiguo, hasta `limit`. */
  listar(filtro: FiltroAsientos): Promise<AsientoData[]>;

  /** Todos los renglones de los asientos de esos orígenes que tocan la cuenta, en el rango de fechas. */
  renglonesDeOrigenes(
    rango: { from: string; to: string },
    origenes: readonly string[],
    cuenta: string,
  ): Promise<RenglonAsiento[]>;

  /** Débitos y créditos por cuenta, en el rango y con el filtro dados. */
  totalesPorCuenta(filtro: FiltroTotalesPorCuenta): Promise<TotalCuenta[]>;

  /** Débitos y créditos por cuenta y sede, de todo lo posteado hasta `hasta` inclusive. */
  totalesPorCuentaYSede(hasta: string): Promise<TotalCuentaSede[]>;

  /** Años (YYYY) con algún asiento, de menor a mayor. */
  aniosConMovimiento(): Promise<number[]>;
}
