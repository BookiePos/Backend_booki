import type {
  CambiosFactura,
  FacturaEscaneadaData,
  HistorialData,
  NuevaFacturaEscaneada,
} from '../factura-escaneada';
import type { InvoiceScanStatus } from '../invoice-scan.constants';

export const FACTURA_ESCANEADA_REPOSITORY = Symbol('FacturaEscaneadaRepository');

/**
 * Facturas escaneadas de la empresa activa. Quien está limitado a sedes
 * (`sedeIds` no nulo) ve las de sus sedes y las que aún no tienen sede y no
 * son de otra gente (ítem 3.10): esa regla vive aquí, en la consulta.
 */
export interface FacturaEscaneadaRepository {
  crear(datos: NuevaFacturaEscaneada): Promise<FacturaEscaneadaData>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<FacturaEscaneadaData | null>;

  /** Las 200 más recientes, filtradas por estado y por el alcance de sedes. */
  listar(filtro: { status?: InvoiceScanStatus; sedeIds: readonly string[] | null }): Promise<FacturaEscaneadaData[]>;

  /**
   * Otra página de la misma factura: mismo NIT y número, aún sin aplicar, la
   * más antigua primero. Con `sedeIds`, solo hermanas de la misma sede o sin
   * sede y a la vista de quien lee.
   */
  buscarHermana(
    de: Pick<FacturaEscaneadaData, 'id' | 'supplierDocNumber' | 'invoiceNumber' | 'sedeId'>,
    sedeIds: readonly string[] | null,
  ): Promise<FacturaEscaneadaData | null>;

  /**
   * Escribe SOLO esos campos (y agrega las entradas de historial) en la
   * factura. `undefined` quita el campo.
   */
  actualizar(id: string, cambios: CambiosFactura, historial?: readonly HistorialData[]): Promise<void>;

  /**
   * Suma `delta` al contador de lecturas con IA con un incremento atómico y
   * devuelve el valor resultante (`undefined` si la factura no existe).
   */
  sumarLecturas(id: string, delta: number): Promise<number | undefined>;

  /** Fija el contador de lecturas (al unir dos facturas se conserva el mayor). */
  fijarLecturas(id: string, lecturas: number): Promise<void>;

  eliminar(id: string): Promise<void>;
}
