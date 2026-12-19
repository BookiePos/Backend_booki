import type {
  AbonoCondicionado,
  CuentaPagarData,
  CuentaViva,
  NuevaCuentaPagar,
} from '../finanzas';
import type { PayableStatus } from '../finance.constants';

export const CUENTA_PAGAR_REPOSITORY = Symbol('CuentaPagarRepository');

/** Cuentas por pagar (CxP) de la empresa activa. */
export interface CuentaPagarRepository {
  /** Por vencimiento. `sedeIds` `null`/ausente = todas. */
  listar(filtro: { sedeIds?: readonly string[] | null; estado?: PayableStatus }): Promise<CuentaPagarData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<CuentaPagarData | null>;

  crear(nueva: NuevaCuentaPagar): Promise<CuentaPagarData>;

  /**
   * Suma el abono con una sola operación atómica condicionada a lo leído: la
   * cuenta no debe estar anulada y su `paidAmount` debe seguir siendo
   * `paidAmountLeido`. Incrementa `paidAmount` (`$inc`), agrega el abono y fija
   * el estado. Devuelve la cuenta ya actualizada, o `null` si no casó.
   */
  abonar(id: string, condicion: AbonoCondicionado): Promise<CuentaPagarData | null>;

  /** Cuentas abiertas o con abono parcial (monto, abonado y vencimiento). */
  listarVivas(sedeIds: readonly string[] | null): Promise<CuentaViva[]>;
}
