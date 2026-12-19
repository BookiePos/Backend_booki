import type {
  CambiosDeduccion,
  DeduccionData,
  FiltroDeducciones,
  NuevaDeduccion,
  NuevoArrastre,
} from '../nomina';

export const DEDUCCION_NOMINA_REPOSITORY = Symbol('DeduccionNominaRepository');

/** Deducciones y consumos de empleados que descuentan las corridas. */
export interface DeduccionNominaRepository {
  crear(nueva: NuevaDeduccion): Promise<DeduccionData>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<DeduccionData | null>;

  /** La más reciente primero. */
  listar(filtro: FiltroDeducciones): Promise<DeduccionData[]>;

  /** Aplica los cambios y guarda. `null` si no existe. */
  actualizar(id: string, cambios: CambiosDeduccion): Promise<DeduccionData | null>;

  /** Las aprobadas (aún sin aplicar) de esos empleados. */
  listarAprobadasDe(employeeIds: readonly string[]): Promise<DeduccionData[]>;

  /** Las del empleado aplicadas a alguna de esas corridas (cualquier estado). */
  listarDeEmpleadoEnCorridas(employeeId: string, corridaIds: readonly string[]): Promise<DeduccionData[]>;

  /** Las que una corrida tiene aplicadas. */
  listarAplicadasDe(corridaId: string): Promise<DeduccionData[]>;

  /**
   * Marca como aplicadas a la corrida las aprobadas de esa lista, condicionado
   * a que sigan aprobadas (transición approved→applied). Devuelve cuántas
   * cambió; si es menos que `ids.length`, otra corrida o una anulación se les
   * adelantó.
   */
  aplicarACorrida(ids: readonly string[], corridaId: string, period: string): Promise<number>;

  /** Devuelve a aprobadas las que esa corrida tenía aplicadas (quita corrida y periodo). */
  soltarDeCorrida(corridaId: string): Promise<void>;

  /** La deducción POS de una venta que ya se aplicó en una corrida, si la hay. */
  buscarAplicadaDeVenta(ventaId: string): Promise<DeduccionData | null>;

  /** Cancela las pendientes o aprobadas de esa venta. */
  cancelarDeVenta(ventaId: string): Promise<void>;

  /** Vuelve a pendientes las canceladas de esa venta. */
  restaurarDeVenta(ventaId: string): Promise<void>;

  /**
   * Crea el arrastre vivo de (corrida, empleado) si no existe. Devuelve `false`
   * si ya había uno (incluido el que ganó una carrera por el índice único).
   */
  crearArrastreSiNoExiste(nuevo: NuevoArrastre): Promise<boolean>;

  /** El arrastre de esa corrida que una nómina siguiente ya descontó, si lo hay. */
  buscarArrastreAplicado(corridaId: string): Promise<DeduccionData | null>;

  /** Anula los arrastres pendientes o aprobados de esa corrida (salen del índice único). */
  anularArrastres(corridaId: string): Promise<void>;
}
