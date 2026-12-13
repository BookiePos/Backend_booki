/** Saldo a favor por cliente y su auxiliar de movimientos, en tipos planos. Montos en COP entero. */

export type TipoMovimientoSaldoFavor = 'abono' | 'consumo' | 'reverso';

export interface SaldoFavorClienteData {
  id: string;
  /** Alias legado de `id`: el contrato HTTP y otros módulos aún leen `_id`. */
  _id: string;
  customerId: string;
  saldo: number;
  customerName?: string;

  /**
   * Movimientos cuyo efecto ya está en `saldo`. Se escribe en la MISMA
   * operación que el `$inc`, condicionada a que el id no esté: es lo que hace
   * que aplicar un movimiento dos veces no mueva nada. El barrido poda los ya
   * confirmados.
   */
  aplicados?: string[];

  createdAt?: Date;
  updatedAt?: Date;
}

export interface SaldoFavorMovimientoData {
  id: string;
  /** Alias legado de `id`: el contrato HTTP y otros módulos aún leen `_id`. */
  _id: string;
  /** Sin cliente: el saldo quedó en la 2805 pero la venta no tenía tercero. */
  customerId?: string | null;
  tipo: TipoMovimientoSaldoFavor;

  /** Siempre positivo: el signo lo da `tipo` (abono y reverso suman, consumo resta). */
  amount: number;

  /** `sale_return` (devolución o rebaja), `nota_sin_referencia` o `sale` (cobro). */
  sourceType: string;
  sourceId: string;
  sedeId?: string;
  fecha: string;
  memo?: string;

  /**
   * Si ya movió el saldo del cliente. Nace en `false` (salvo sin tercero) y
   * pasa a `true` DESPUÉS de mover el saldo, que lleva su propia marca
   * (`SaldoFavorCliente.aplicados`). El barrido repasa los que quedaron en
   * `false` por un corte, y la marca impide aplicarlos dos veces.
   */
  aplicado: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

