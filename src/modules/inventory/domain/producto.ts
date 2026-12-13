import type { ItemType } from './inventory.constants';

/**
 * Tipos planos del producto de inventario (sin Mongoose ni ObjectId). Los
 * repositorios entregan y reciben esto; qué base los guarda es asunto de la
 * infraestructura.
 */

/** Un ítem de inventario tal como lo ve el negocio. */
export interface ProductoData {
  id: string;
  /**
   * Alias legado de `id`: las respuestas HTTP y varios módulos siguen leyendo
   * `_id`. Desaparece cuando se retire el contrato viejo.
   */
  _id: string;
  sku: string;
  itemType: ItemType;
  isPackaging: boolean;
  name: string;
  brand?: string;
  supplier?: string;
  supplierId?: string;
  description?: string;
  categoryId?: string;
  unit: string;
  weight?: number;
  purchaseUnit?: string;
  purchaseFactor?: number;
  barcode?: string;
  perishable: boolean;
  trackLots: boolean;
  shelfLifeDays?: number;
  expiresAt?: Date;
  minStock: number;
  cost: number;
  salePrice?: number;
  imageUrl?: string;
  imagePathname?: string;
  active: boolean;
  /** Producto en el que se fusionó este duplicado. */
  mergedInto?: string;
  mergedAt?: Date;
  variantOf?: string;
  variantAttrs?: Record<string, string>;
  variantAxes?: { name: string; values: string[] }[];
  createdAt?: Date;
  updatedAt?: Date;
}

/** Categoría con la forma mínima con que se muestra dentro de un producto. */
export interface CategoriaRefData {
  _id: string;
  name: string;
}

/** Un producto con su categoría resuelta (`null` si la categoría ya no existe). */
export type ProductoListado = Omit<ProductoData, 'categoryId'> & {
  categoryId?: CategoriaRefData | null;
};

/** Datos para crear un producto: sin los campos que pone la base. */
export type NuevoProducto = Partial<
  Omit<ProductoData, 'id' | '_id' | 'createdAt' | 'updatedAt'>
> &
  Pick<ProductoData, 'sku' | 'name'>;

/**
 * Cambios a una ficha. Una llave presente con valor `undefined` quita el
 * campo; una ausente lo deja como está.
 */
export type CambiosProducto = Partial<
  Omit<ProductoData, 'id' | '_id' | 'createdAt' | 'updatedAt'>
>;

export interface CategoriaProductoData {
  id: string;
  _id: string;
  name: string;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}
