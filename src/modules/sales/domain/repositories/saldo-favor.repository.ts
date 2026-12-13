import type {
  SaldoFavorClienteData,
  SaldoFavorMovimientoData,
  TipoMovimientoSaldoFavor,
} from '../saldo-favor-registros';

export const SALDO_FAVOR_CLIENTE_REPOSITORY = Symbol('SaldoFavorClienteRepository');
export const SALDO_FAVOR_MOVIMIENTO_REPOSITORY = Symbol('SaldoFavorMovimientoRepository');

export type NuevoMovimientoSaldoFavor = Pick<
  SaldoFavorMovimientoData,
  'customerId' | 'tipo' | 'amount' | 'sourceType' | 'sourceId' | 'sedeId' | 'fecha' | 'memo' | 'aplicado'
>;

/**
 * Saldo a favor por cliente (la 2805). El saldo se mueve y se marca en UNA
 * escritura (`$inc` + el id del movimiento en `aplicados`, condicionada a que
 * el id no esté): repetirla no mueve nada.
 */
export interface SaldoFavorClienteRepository {
  buscarPorCliente(customerId: string): Promise<SaldoFavorClienteData | null>;

  /** Todas las filas, el mayor saldo primero. */
  listar(): Promise<SaldoFavorClienteData[]>;

  /**
   * Gasta `monto` solo si el saldo lo cubre y el movimiento aún no está
   * marcado. `false` si no entró (no alcanza, o ya estaba aplicado).
   */
  descontar(customerId: string, movimientoId: string, monto: number): Promise<boolean>;

  /**
   * Suma `monto` marcando el movimiento, creando la fila si no existe. Con
   * `nombre` también lo guarda. No hace nada si el movimiento ya estaba marcado.
   * @throws ClaveDuplicadaError (`saldo_del_cliente`) si el upsert choca con el
   * índice único del cliente (reintento de algo ya aplicado, o dos primeros
   * abonos a la vez).
   */
  sumar(customerId: string, movimientoId: string, monto: number, nombre?: string): Promise<void>;

  /** Si el saldo del cliente ya lleva el efecto de ese movimiento. */
  estaMarcado(customerId: string, movimientoId: string): Promise<boolean>;

  /** Deshace en una sola escritura lo que `descontar`/`sumar` movió, si la marca está. */
  deshacer(customerId: string, movimientoId: string, delta: number): Promise<void>;

  /** Filas con alguna marca, hasta `limite`. */
  listarConMarcas(limite: number): Promise<SaldoFavorClienteData[]>;

  /** Quita esas marcas de la fila. */
  quitarMarcas(id: string, movimientoIds: readonly string[]): Promise<void>;
}

/** Auxiliar del saldo a favor: una fila por origen y tipo (índice único). */
export interface SaldoFavorMovimientoRepository {
  /** Reserva el origen. `null` si ya estaba (reintento). */
  reservar(datos: NuevoMovimientoSaldoFavor): Promise<SaldoFavorMovimientoData | null>;

  buscarPorOrigen(
    sourceType: string,
    sourceId: string,
    tipo: TipoMovimientoSaldoFavor,
  ): Promise<SaldoFavorMovimientoData | null>;

  /** Los sin aplicar, con tercero, creados antes de `antesDe`, el más viejo primero. */
  listarSinAplicar(antesDe: Date, limite: number): Promise<SaldoFavorMovimientoData[]>;

  /** De esos ids, los ya confirmados creados antes de `antesDe`. */
  listarConfirmadosAntesDe(ids: readonly string[], antesDe: Date): Promise<SaldoFavorMovimientoData[]>;

  /** Marca el movimiento como aplicado. */
  confirmar(id: string): Promise<void>;

  eliminar(id: string): Promise<void>;

  /** Neto por cliente (`null` = sin tercero): abonos y reversos suman, consumos restan. */
  netoPorCliente(): Promise<{ customerId: string | null; neto: number }[]>;
}
