import type { CierreSesionCaja, NuevaSesionCaja, SesionCaja } from '../caja';

export const SESION_CAJA_REPOSITORY = Symbol('SesionCajaRepository');

/** Turnos de caja de la empresa activa. */
export interface SesionCajaRepository {
  /** El turno abierto de la sede, si lo hay. */
  buscarAbierta(sedeId: string): Promise<SesionCaja | null>;

  /**
   * Abre un turno. Una sola caja abierta por sede (índice único parcial).
   * @throws CajaYaAbiertaError si la apertura no se pudo guardar.
   */
  abrir(nueva: NuevaSesionCaja): Promise<SesionCaja>;

  /** Congela el cierre en el turno y lo marca `closed`. */
  cerrar(id: string, cierre: CierreSesionCaja): Promise<SesionCaja>;

  /**
   * Turnos de esas sedes abiertos en el rango [desde, hasta), más los que están
   * abiertos ahora si `incluirAbiertas`; el más reciente primero.
   */
  listarDelDia(
    sedeIds: readonly string[],
    rango: { desde: Date; hasta: Date },
    incluirAbiertas: boolean,
  ): Promise<SesionCaja[]>;

  /** Turnos abiertos ahora (de esas sedes, o de todas con `null`), el más antiguo primero. */
  listarAbiertas(sedeIds: readonly string[] | null): Promise<SesionCaja[]>;

  /** Turnos cerrados entre `desde` y `hasta` (inclusive), el último cierre primero. */
  listarCerradas(rango: { desde: Date; hasta: Date }, sedeIds: readonly string[] | null): Promise<SesionCaja[]>;

  /** Página del historial de la sede (abiertos y cerrados), el más reciente primero. */
  historial(sedeId: string, pagina: number, limite: number): Promise<{ total: number; rows: SesionCaja[] }>;
}
