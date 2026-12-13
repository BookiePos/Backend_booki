import type { CuentaData, LineaCuentaData } from '../cuenta';
import type { OrderStatus } from '../order.constants';

export const CUENTA_REPOSITORY = Symbol('CuentaRepository');

export type NuevaCuenta = Pick<CuentaData, 'orderNumber' | 'sedeId' | 'status' | 'openedById' | 'openedByEmail'> &
  Partial<Pick<CuentaData, 'label' | 'note' | 'lines' | 'restaurantOrderId'>>;

/** Lo que `actualizar` puede cambiar de una cuenta; una llave con `undefined` quita el campo. */
export interface CambiosCuenta {
  label?: string;
  note?: string;
  lines?: LineaCuentaData[];
  status?: OrderStatus;
  closedAt?: Date;
}

/** Cuentas abiertas (comandas) de la empresa activa. */
export interface CuentaRepository {
  /** @throws ClaveDuplicadaError si el número ya existe en la sede. */
  crear(datos: NuevaCuenta): Promise<CuentaData>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<CuentaData | null>;

  /** Cuentas de la sede en ese estado, la más recién tocada primero. */
  listarPorSede(sedeId: string, status: OrderStatus): Promise<CuentaData[]>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: CambiosCuenta): Promise<CuentaData | null>;

  /**
   * "Toma" lo que se va a cobrar con una escritura condicionada a que la
   * cuenta siga abierta y su `paymentSeq` sea el leído: solo un cobro gana.
   * Fija lo pagado de cada línea, sube la secuencia y, con `cierreEn`, la cierra.
   * `null` si perdió.
   */
  tomarCobro(
    id: string,
    secuenciaLeida: number,
    pagadoDespues: readonly number[],
    cierreEn?: Date,
  ): Promise<CuentaData | null>;

  /** Devuelve lo tomado por un cobro cuya venta falló (no baja `paymentSeq`). */
  devolverCobro(id: string, pagadoAntes: readonly number[]): Promise<void>;

  /** Enlaza una venta a la cuenta: `saleId` guarda la última y `saleIds` todas. */
  enlazarVenta(id: string, ventaId: string): Promise<void>;
}
