import type {
  CambiosCuentaTesoreria,
  CuentaTesoreriaData,
  NuevaCuentaTesoreria,
} from '../finanzas';
import type { AccountAutoKey } from '../finance.constants';

export const CUENTA_TESORERIA_REPOSITORY = Symbol('CuentaTesoreriaRepository');

/** Cuentas de banco, billetera y caja de la empresa activa. */
export interface CuentaTesoreriaRepository {
  /**
   * Por nombre. Con `sedeIds` trae las de esas sedes más las consolidadas (sin
   * sede); con `null` trae todas.
   */
  listar(sedeIds: readonly string[] | null): Promise<CuentaTesoreriaData[]>;

  /** Cuentas activas cuyo `autoMethods` incluye la llave (medio o canal). */
  listarActivasPorLlave(llave: AccountAutoKey): Promise<CuentaTesoreriaData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<CuentaTesoreriaData | null>;

  crear(nueva: NuevaCuentaTesoreria): Promise<CuentaTesoreriaData>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: CambiosCuentaTesoreria): Promise<CuentaTesoreriaData | null>;
}
