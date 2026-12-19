import type {
  ColillaData,
  ColillasDeEmpleado,
  CorridaData,
  CorridaResumenData,
  FiltroColillasDeEmpleado,
  NuevaCorrida,
  PagoCorrida,
  TotalesCorrida,
} from '../nomina';

export const CORRIDA_NOMINA_REPOSITORY = Symbol('CorridaNominaRepository');

/** Corridas de nómina (una por periodo, cobertura y sede) de la empresa activa. */
export interface CorridaNominaRepository {
  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<CorridaData | null>;

  /** La corrida de ese periodo y cobertura (`sedeId: null` = consolidada). */
  buscarPorPeriodoCobertura(period: string, coverage: string, sedeId: string | null): Promise<CorridaData | null>;

  /** Corridas en borrador de esos periodos (sin colillas). */
  listarBorradores(periodos: readonly string[]): Promise<CorridaResumenData[]>;

  /** La última corrida cerrada (por periodo), sin colillas; `null` si no hay. */
  ultimaCerrada(): Promise<CorridaResumenData | null>;

  /**
   * Las 60 más recientes, sin colillas. `sedeIds` limita a las corridas por
   * sede de esas sedes; `null` = todas.
   */
  listarResumen(sedeIds: readonly string[] | null): Promise<CorridaResumenData[]>;

  /**
   * Todas las corridas, sin colillas y solo con lo que el «Real» de finanzas
   * necesita (periodo, sede, cobertura, estado, creación y totals.costo).
   */
  listarParaResultados(): Promise<CorridaResumenData[]>;

  /**
   * La corrida más reciente (por periodo y luego por creación), sin colillas.
   * Con `sedeIds`: las corridas por sede de esas sedes y las consolidadas;
   * `null` = todas.
   */
  ultimaDeAlcance(sedeIds: readonly string[] | null): Promise<CorridaResumenData | null>;

  /** ¿Hay una corrida cerrada de alguno de esos periodos que incluya al empleado? Devuelve su periodo. */
  periodoCerradoConEmpleado(periodos: readonly string[], employeeId: string): Promise<string | null>;

  /** ¿Hay una corrida CERRADA de ese periodo con alguno de esos empleados? */
  hayCerradaConEmpleados(period: string, employeeIds: readonly string[]): Promise<boolean>;

  /** Corridas de ese periodo (cualquier estado) con alguno de esos empleados, sin colillas. */
  listarDelPeriodoConEmpleados(period: string, employeeIds: readonly string[]): Promise<CorridaResumenData[]>;

  /** Todas las corridas de ese periodo (cualquier estado y cobertura), con sus colillas. */
  listarDelPeriodo(period: string): Promise<CorridaData[]>;

  /** Colillas de un empleado en las corridas de esos periodos y estados. */
  colillasDeEmpleado(filtro: FiltroColillasDeEmpleado): Promise<ColillasDeEmpleado[]>;

  crear(nueva: NuevaCorrida): Promise<CorridaData>;

  eliminar(id: string): Promise<void>;

  /** Reemplaza las colillas y los totales. `null` si no existe. */
  reemplazarCalculo(id: string, calculo: { slips: ColillaData[]; totals: TotalesCorrida }): Promise<CorridaData | null>;

  /** Fija (o reemplaza) el pago declarado. `null` si no existe. */
  fijarPago(id: string, pago: PagoCorrida): Promise<CorridaData | null>;

  /** Pasa a cerrada, con su fecha de cierre y el pago declarado si lo hay. `null` si no existe. */
  cerrar(id: string, cierre: { closedAt: Date; pago?: PagoCorrida }): Promise<CorridaData | null>;

  /** Deshace el cierre: vuelve a borrador, sin fecha de cierre ni pago. `null` si no existe. */
  reabrir(id: string): Promise<CorridaData | null>;
}
