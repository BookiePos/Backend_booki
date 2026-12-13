import type { CuentaContable, CuentaSemilla, NuevaCuentaContable } from '../asiento';

export const CUENTA_CONTABLE_REPOSITORY = Symbol('CuentaContableRepository');

/** Plan de cuentas de la empresa activa. */
export interface CuentaContableRepository {
  /**
   * Asegura que existan estas cuentas del plan base, una por una: inserta solo
   * las que faltan y nunca pisa una existente. Idempotente y tolera dos
   * requests sembrando a la vez (el código es único).
   */
  asegurarPlanBase(plan: readonly CuentaSemilla[]): Promise<void>;

  /** Ordenadas por código. */
  listar(): Promise<CuentaContable[]>;

  buscarPorCodigos(codigos: readonly string[]): Promise<CuentaContable[]>;

  existe(codigo: string): Promise<boolean>;

  crear(cuenta: NuevaCuentaContable): Promise<CuentaContable>;
}
