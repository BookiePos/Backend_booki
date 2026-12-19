import type { CambiosDescuento, DescuentoData, NuevoDescuento } from '../discount';

export const DESCUENTO_REPOSITORY = Symbol('DescuentoRepository');

/** Descuentos predefinidos por sede. */
export interface DescuentoRepository {
  /** Los de la sede, activos primero y luego por nombre. */
  listarDeSede(sedeId: string): Promise<DescuentoData[]>;

  /** Solo los activos de la sede con esos ids (para aplicarlos en una venta). */
  activosDeSede(sedeId: string, ids: readonly string[]): Promise<DescuentoData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<DescuentoData | null>;

  crear(nuevo: NuevoDescuento): Promise<DescuentoData>;

  /** `null` si no existe. */
  actualizar(id: string, cambios: CambiosDescuento): Promise<DescuentoData | null>;

  eliminar(id: string): Promise<void>;
}
