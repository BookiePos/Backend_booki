import type {
  CambiosProductoVendible,
  NuevoProductoVendible,
  ProductoVendibleData,
} from '../producto-vendible';

export const PRODUCTO_VENDIBLE_REPOSITORY = Symbol('ProductoVendibleRepository');

/** Productos vendibles del POS de la empresa activa. El SKU es único. */
export interface ProductoVendibleRepository {
  /**
   * Por nombre. Con la categoría, el ítem de inventario, la receta y el
   * empaque RESUELTOS (nombre, sku, unidad).
   */
  listarConRefs(incluirInactivos: boolean): Promise<ProductoVendibleData[]>;

  /** Un vendible con sus referencias resueltas. `null` si no existe o el id no es válido. */
  buscarConRefs(id: string): Promise<ProductoVendibleData | null>;

  /** Un vendible con las referencias como ids. `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<ProductoVendibleData | null>;

  /** El vendible con ese SKU (ya normalizado), salvo `excluirId`. */
  buscarPorSku(sku: string, excluirId?: string): Promise<ProductoVendibleData | null>;

  /**
   * Los activos con precio de venta, por nombre. Con la categoría y el ítem de
   * inventario (sku, código de barras, variante y su padre) resueltos: lo que
   * el POS necesita para escanear y agrupar variantes.
   */
  listarVendibles(): Promise<ProductoVendibleData[]>;

  /** Cuántos vendibles tienen un SKU que coincide con el patrón. */
  contarPorSku(patron: RegExp): Promise<number>;

  /** Cuántos vendibles tienen un SKU que NO coincide con el patrón. */
  contarSkuAjenos(patron: RegExp): Promise<number>;

  /** Cuántos de esos ids (válidos) existen como vendibles. */
  contarPorIds(ids: readonly string[]): Promise<number>;

  /** Los vendibles activos por nombre, con lo mínimo para la vista previa de una lista de precios. */
  listarActivosResumen(): Promise<{ id: string; name: string; salePrice: number }[]>;

  /** Solo el empaque de esos vendibles, con el ítem resuelto (nombre). Ids inválidos se ignoran. */
  listarEmpaques(ids: readonly string[]): Promise<ProductoVendibleData[]>;

  /** Los vendibles que declaran empaque (solo importa su `packaging`). */
  listarConEmpaque(): Promise<ProductoVendibleData[]>;

  /** Los de fuente inventario que se abastecen de alguno de esos ítems de inventario. */
  listarPorInventario(productoIds: readonly string[]): Promise<ProductoVendibleData[]>;

  /** El vendible AUTOMÁTICO de un ítem de inventario. */
  buscarAutomaticoDeInventario(productoId: string): Promise<ProductoVendibleData | null>;

  /** Un vendible creado a mano para ese ítem de inventario o que ya usa ese SKU. */
  buscarManualDeInventarioOSku(productoId: string, sku: string): Promise<ProductoVendibleData | null>;

  /** Crea el vendible (el SKU es único: un duplicado lo rechaza la base). */
  crear(nuevo: NuevoProductoVendible): Promise<ProductoVendibleData>;

  /** Aplica los cambios y guarda. `null` si no existe. */
  actualizar(id: string, cambios: CambiosProductoVendible): Promise<ProductoVendibleData | null>;

  eliminar(id: string): Promise<void>;

  /** Borra los vendibles automáticos de ese ítem de inventario. */
  eliminarAutomaticosDeInventario(productoId: string): Promise<void>;
}
