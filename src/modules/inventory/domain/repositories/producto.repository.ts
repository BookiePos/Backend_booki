import type {
  CambiosProducto,
  NuevoProducto,
  ProductoData,
} from '../producto';
import type { UnidadDeTrabajo } from './unidad-de-trabajo';

export const PRODUCTO_REPOSITORY = Symbol('ProductoRepository');

/** Fichas de inventario de la empresa activa. */
export interface ProductoRepository {
  /**
   * Fichas por nombre. `esEmpaque` filtra por la marca: `true` solo empaques,
   * `false` todo lo que no lo es (incluidas las fichas sin la marca), y sin
   * valor todo junto.
   */
  listar(filtro: { incluirInactivos: boolean; esEmpaque?: boolean }): Promise<ProductoData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<ProductoData | null>;

  buscarPorIds(ids: string[]): Promise<ProductoData[]>;

  /** Las fichas cuyo SKU está en la lista (ya normalizados). */
  buscarPorSkus(skus: string[]): Promise<ProductoData[]>;

  /** Cuántas fichas tienen un SKU que NO coincide con el patrón. */
  contarSkuAjenos(patron: RegExp): Promise<number>;

  /** `sku` ya normalizado (mayúsculas, sin espacios). */
  buscarPorSku(sku: string): Promise<ProductoData | null>;

  /** Alguna ficha con uno de esos SKU, salvo la de `excluirId`. */
  buscarChoqueDeSku(skus: string[], excluirId?: string): Promise<ProductoData | null>;

  /** Fichas activas y no fusionadas, salvo `excluirId`: candidatas a duplicado. */
  listarActivasNoFusionadas(excluirId: string): Promise<ProductoData[]>;

  crear(datos: NuevoProducto): Promise<ProductoData>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(
    id: string,
    cambios: CambiosProducto,
    unidad?: UnidadDeTrabajo,
  ): Promise<ProductoData | null>;

  contarConCategoria(categoriaId: string): Promise<number>;

  /** Marca como empaque las fichas que aún no lo están; devuelve cuántas cambió. */
  marcarComoEmpaque(ids: string[]): Promise<number>;

  eliminar(id: string, unidad?: UnidadDeTrabajo): Promise<void>;

  /** Deja la ficha inactiva y apuntando al producto en que se fusionó. */
  marcarFusionado(id: string, destinoId: string, unidad?: UnidadDeTrabajo): Promise<void>;

  /** Escribe esos campos tal cual, sin pasar por el guardado completo. */
  fijarCampos(id: string, campos: CambiosProducto, unidad?: UnidadDeTrabajo): Promise<void>;
}
