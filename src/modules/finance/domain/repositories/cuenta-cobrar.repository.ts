import type {
  AbonoCondicionado,
  AjusteCartera,
  CuentaCobrarData,
  CuentaViva,
  NuevaCuentaCobrar,
} from '../finanzas';
import type { ReceivableStatus } from '../finance.constants';

export const CUENTA_COBRAR_REPOSITORY = Symbol('CuentaCobrarRepository');

/** Cuentas por cobrar (CxC, el fiado) de la empresa activa. */
export interface CuentaCobrarRepository {
  /** Por vencimiento. `sedeIds` `null`/ausente = todas. */
  listar(filtro: { sedeIds?: readonly string[] | null; estado?: ReceivableStatus }): Promise<CuentaCobrarData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<CuentaCobrarData | null>;

  crear(nueva: NuevaCuentaCobrar): Promise<CuentaCobrarData>;

  /**
   * Suma el abono con una sola operación atómica condicionada a lo leído: la
   * cuenta no debe estar anulada y su `paidAmount` debe seguir siendo
   * `paidAmountLeido`. Incrementa `paidAmount` (`$inc`), agrega el abono y fija
   * el estado. Devuelve la cuenta ya actualizada, o `null` si no casó.
   */
  abonar(id: string, condicion: AbonoCondicionado): Promise<CuentaCobrarData | null>;

  /** Cuentas abiertas o con abono parcial (monto, abonado y vencimiento). */
  listarVivas(sedeIds: readonly string[] | null): Promise<CuentaViva[]>;

  // ── Fiado de una venta ──────────────────────────────────────────────────

  /** La cuenta que dejó el fiado de esa venta, en cualquier estado. */
  buscarDeVenta(ventaId: string): Promise<CuentaCobrarData | null>;

  /** La cuenta del fiado de esa venta, salvo que esté anulada. */
  buscarNoAnuladaDeVenta(ventaId: string): Promise<CuentaCobrarData | null>;

  /**
   * Anula la cuenta del fiado de la venta SOLO si sigue abierta y sin abonos,
   * en una sola operación atómica. `false` si no casó.
   */
  anularSiSinAbonos(ventaId: string): Promise<boolean>;

  /** Deshace `anularSiSinAbonos`: la reabre solo si sigue anulada y sin abonos. */
  reabrirAnulada(ventaId: string): Promise<void>;

  // ── Descuentos a la cartera (devoluciones, rebajas, notas sin referencia) ──

  /** Cuentas abiertas o con abono parcial del cliente, de la más vieja a la más nueva. */
  listarAbiertasDeCliente(clienteId: string): Promise<CuentaCobrarData[]>;

  /** Cuentas con un descuento de esa operación; con `clienteId`, solo las de ese cliente. */
  listarConAjuste(returnId: string, clienteId?: string): Promise<CuentaCobrarData[]>;

  /**
   * Baja la cuenta por `ajuste.amount` y deja constancia del descuento, con una
   * operación atómica condicionada a lo leído (monto, abonado, no anulada): un
   * abono que entre a la vez no se pisa. `null` si no casó.
   */
  descontar(
    cuenta: Pick<CuentaCobrarData, 'id' | 'amount' | 'paidAmount'>,
    ajuste: AjusteCartera,
    estado: ReceivableStatus,
  ): Promise<CuentaCobrarData | null>;

  /**
   * Deshace un descuento: devuelve `abono` a la cuenta y quita su constancia.
   * La cuenta se busca por id o por la venta que la originó. `null` si no hay.
   */
  revertirAjuste(
    donde: { cuentaId: string } | { ventaId: string },
    returnId: string,
    abono: number,
  ): Promise<CuentaCobrarData | null>;

  /** Fija el estado de la cuenta (tras revertir un descuento). */
  fijarEstado(id: string, estado: ReceivableStatus): Promise<void>;
}
