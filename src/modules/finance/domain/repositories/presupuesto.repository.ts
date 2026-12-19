import type { CambiosPresupuesto, NuevoPresupuesto, PresupuestoData } from '../finanzas';

export const PRESUPUESTO_REPOSITORY = Symbol('PresupuestoRepository');

/** Presupuestos anuales de la empresa activa. */
export interface PresupuestoRepository {
  /**
   * Del año más reciente al más antiguo, y por nombre. Con `sedeIds` trae los de
   * esas sedes más los consolidados (sin sede); con `null` trae todos.
   */
  listar(filtro: { sedeIds: readonly string[] | null; fiscalYear?: number }): Promise<PresupuestoData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<PresupuestoData | null>;

  crear(nuevo: NuevoPresupuesto): Promise<PresupuestoData>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: CambiosPresupuesto): Promise<PresupuestoData | null>;

  eliminar(id: string): Promise<void>;
}
