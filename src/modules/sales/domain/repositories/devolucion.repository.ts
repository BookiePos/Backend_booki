import type { DevolucionData } from '../devolucion';

export const DEVOLUCION_REPOSITORY = Symbol('DevolucionRepository');

/** La rebaja no lleva motivo ni destino de mercancía: solo la devolución. */
export type NuevaDevolucion = Omit<DevolucionData, 'id' | '_id' | 'createdAt' | 'updatedAt' | 'reason' | 'restock'> &
  Partial<Pick<DevolucionData, 'reason' | 'restock'>>;

/**
 * Campos de la devolución que los pasos van fijando (cartera, nota, stock,
 * caja, libro); una llave con `undefined` quita el campo.
 */
export type CambiosDevolucion = Partial<
  Pick<
    DevolucionData,
    | 'estado'
    | 'carteraHecha'
    | 'stockHecho'
    | 'cajaHecha'
    | 'asientoHecho'
    | 'wasteRecorded'
    | 'abonoCartera'
    | 'aSaldoFavor'
    | 'notaFiscal'
    | 'customerId'
  >
>;

/**
 * Devoluciones y rebajas posteriores de las ventas. La llave de idempotencia
 * por venta es un índice único: el segundo registro con la misma llave choca.
 */
export interface DevolucionRepository {
  /** @throws ClaveDuplicadaError (`llave_de_devolucion`) si la llave ya se usó en esa venta. */
  crear(datos: NuevaDevolucion): Promise<DevolucionData>;

  buscarPorId(id: string): Promise<DevolucionData | null>;

  buscarPorLlave(ventaId: string, llave: string): Promise<DevolucionData | null>;

  /** Las de la venta, de la más reciente atrás. */
  listarDeVenta(ventaId: string): Promise<DevolucionData[]>;

  /** Las de la venta, sin orden garantizado. */
  todasDeVenta(ventaId: string): Promise<DevolucionData[]>;

  contarDeVenta(ventaId: string): Promise<number>;

  /** Escribe esos campos tal cual. */
  actualizar(id: string, cambios: CambiosDevolucion): Promise<void>;

  eliminar(id: string): Promise<void>;

  /**
   * Toma el turno de una devolución abierta: solo si nadie lo tiene o el
   * anterior ya venció. Devuelve el registro FRESCO, o `null` si otro lo tiene.
   */
  tomarTurno(id: string, hasta: Date, ahora: Date): Promise<DevolucionData | null>;

  /** Suelta el turno solo si sigue siendo ese (el propio). */
  soltarTurno(id: string, turno: Date): Promise<void>;

  /** Abiertas (`en_curso` o `pendiente_caja`) de esas sedes (o de todas con `null`), la más vieja primero. */
  listarAbiertas(
    sedeIds: readonly string[] | null,
    pagina: number,
    limite: number,
  ): Promise<{ items: DevolucionData[]; total: number }>;

  /** `en_curso` creadas antes de `antesDe` y sin turno vigente, la más vieja primero. */
  listarVaradas(antesDe: Date, ahora: Date, limite: number): Promise<DevolucionData[]>;

  /** Cuántas devoluciones o rebajas de cada venta siguen sin nota emitida (ni resuelta sin nota). */
  contarSinNotaPorVenta(ventaIds: readonly string[]): Promise<Map<string, number>>;

  /** Las de la venta cuya nota no se emitió, de la más vieja a la más nueva. */
  listarSinNota(ventaId: string): Promise<DevolucionData[]>;
}
