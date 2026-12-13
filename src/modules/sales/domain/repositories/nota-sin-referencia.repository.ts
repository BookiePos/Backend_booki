import type { NotaSinReferenciaData } from '../nota-sin-referencia';

export const NOTA_SIN_REFERENCIA_REPOSITORY = Symbol('NotaSinReferenciaRepository');

export type NuevaNotaSinReferencia = Pick<
  NotaSinReferenciaData,
  | 'sedeId'
  | 'customerId'
  | 'customerName'
  | 'docNumber'
  | 'concepto'
  | 'desde'
  | 'hasta'
  | 'amount'
  | 'refundMethod'
  | 'reason'
  | 'idempotencyKey'
  | 'estado'
  | 'procesandoHasta'
  | 'userId'
  | 'userEmail'
>;

/** Campos que los pasos de la nota van fijando; `undefined` quita el campo. */
export type CambiosNotaSinReferencia = Partial<
  Pick<
    NotaSinReferenciaData,
    | 'estado'
    | 'cajaHecha'
    | 'asientoHecho'
    | 'abonoCartera'
    | 'carteraHecha'
    | 'asignaciones'
    | 'notaFiscal'
    | 'iva'
    | 'inc'
    | 'amount'
  >
>;

/** Descuentos posteriores sin referencia a una venta (NC 22 de la FEV). */
export interface NotaSinReferenciaRepository {
  /** @throws ClaveDuplicadaError (`llave_de_nota`) si la llave ya existe. */
  crear(datos: NuevaNotaSinReferencia): Promise<NotaSinReferenciaData>;

  buscarPorId(id: string): Promise<NotaSinReferenciaData | null>;

  buscarPorLlave(llave: string): Promise<NotaSinReferenciaData | null>;

  /** De la sede, la más reciente primero, hasta `limite`. */
  listarDeSede(sedeId: string, limite: number): Promise<NotaSinReferenciaData[]>;

  /** Las que asignaron algo a esa venta (tope cruzado de las rebajas). */
  listarConAsignacionA(ventaId: string): Promise<NotaSinReferenciaData[]>;

  /** Escribe esos campos tal cual. */
  actualizar(id: string, cambios: CambiosNotaSinReferencia): Promise<void>;

  /**
   * Toma el turno de una operación abierta: solo si nadie lo tiene o el
   * anterior ya venció. Devuelve el registro FRESCO, o `null` si otro lo tiene.
   */
  tomarTurno(id: string, hasta: Date, ahora: Date): Promise<NotaSinReferenciaData | null>;

  /** Suelta el turno solo si sigue siendo ese (el propio). */
  soltarTurno(id: string, turno: Date): Promise<void>;

  /** `en_curso` creadas antes de `antesDe` y sin turno vigente, la más vieja primero. */
  listarVaradas(antesDe: Date, ahora: Date, limite: number): Promise<NotaSinReferenciaData[]>;

  eliminar(id: string): Promise<void>;
}
