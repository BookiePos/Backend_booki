import type { OrderStatus } from './order.constants';

/** Cuenta abierta (comanda) de una sede, en tipos planos. Montos en COP entero. */

export interface LineaCuentaData {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  qty: number;

  /** Precio unitario al momento de agregar (referencial; el cobro recalcula). */
  unitPrice: number;
  lineTotal: number;

  /**
   * Cuánto de esta línea ya se cobró.
   *
   * Es lo que permite dividir la cuenta: cada cobro paga un subconjunto y la
   * comanda sigue abierta hasta que no quede nada. En una comanda que se paga
   * entera vale 0 hasta el cobro y `qty` después, así que las que ya existen
   * siguen comportándose igual.
   */
  paidQty: number;
}

export interface CuentaData {
  id: string;
  /** Alias legado de `id`: el contrato HTTP y otros módulos aún leen `_id`. */
  _id: string;
  /** Consecutivo por sede, ej. "CENTRO-C-000012". */
  orderNumber: string;
  sedeId: string;
  status: OrderStatus;

  /** Etiqueta libre: mesa, nombre del cliente, etc. */
  label?: string;
  note?: string;
  lines: LineaCuentaData[];
  openedById: string;
  openedByEmail: string;

  /**
   * Última venta generada al liquidar. Se conserva porque ya lo leen las
   * pantallas; con la cuenta dividida hay varias y están todas en `saleIds`.
   */
  saleId?: string;

  /** Todas las ventas de esta comanda, en el orden en que se cobraron. */
  saleIds: string[];

  /**
   * Contador de cobros, para el bloqueo optimista.
   *
   * Dos meseros cobrando partes distintas de la misma mesa al mismo tiempo
   * leerían las mismas cantidades pendientes y las cobrarían dos veces. Cada
   * cobro exige que el contador siga siendo el que leyó; el segundo pierde y
   * vuelve a intentar con los datos frescos.
   */
  paymentSeq: number;

  /** Comanda de restaurante que originó esta cuenta (puente restaurante → POS). */
  restaurantOrderId?: string;
  closedAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}


/** La sede de una cuenta como la muestra el contrato HTTP (lo que traía el `populate`). */
export interface SedeRefCuenta {
  _id: string;
  code: string;
  name: string;
}

/** Una cuenta con su sede resuelta en `sedeId`. */
export type CuentaConSede = Omit<CuentaData, 'sedeId'> & { sedeId: SedeRefCuenta };
