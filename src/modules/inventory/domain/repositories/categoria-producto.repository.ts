import type { CategoriaProductoData } from '../producto';

export const CATEGORIA_PRODUCTO_REPOSITORY = Symbol('CategoriaProductoRepository');

/** Categorías de los ítems de inventario. */
export interface CategoriaProductoRepository {
  /** Las activas, por nombre. */
  listarActivas(): Promise<CategoriaProductoData[]>;

  /** Todas, activas o no. */
  listarTodas(): Promise<CategoriaProductoData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<CategoriaProductoData | null>;

  buscarPorIds(ids: string[]): Promise<CategoriaProductoData[]>;

  /** Con ese nombre exacto, salvo la de `excluirId`. */
  buscarPorNombre(nombre: string, excluirId?: string): Promise<CategoriaProductoData | null>;

  crear(nombre: string): Promise<CategoriaProductoData>;

  actualizar(id: string, cambios: { name?: string; active?: boolean }): Promise<CategoriaProductoData | null>;

  eliminar(id: string): Promise<void>;
}
