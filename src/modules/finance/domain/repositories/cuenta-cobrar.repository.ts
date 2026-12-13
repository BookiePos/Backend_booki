import type {
  AbonoCondicionado,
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
}
