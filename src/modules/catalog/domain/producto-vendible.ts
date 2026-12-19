import type {
  CatalogSourceType,
  IvaRate,
  IvaType,
  TratamientoFiscal,
} from './catalog.constants';

/**
 * Tipos planos del producto vendible del POS (sin Mongoose ni ObjectId). Los
 * repositorios entregan y reciben esto; qué base los guarda es asunto de la
 * infraestructura.
 */

/** El padre que agrupa las variantes de un ítem de inventario. */
export interface PadreVariantesRef {
  _id: string;
  name?: string;
  sku?: string;
  variantAxes?: { name: string; values: string[] }[];
}

/** Un ítem de inventario resuelto dentro de un vendible (solo los campos que se piden). */
export interface InventarioRef {
  _id: string;
  name?: string;
  sku?: string;
  unit?: string;
  barcode?: string;
  variantAttrs?: Record<string, string>;
  variantOf?: PadreVariantesRef | string | null;
}

/** Una categoría resuelta dentro de un vendible. */
export interface CategoriaRef {
  _id: string;
  name: string;
}

/** Referencia a un ítem de inventario: su id, o el ítem resuelto si el repositorio lo cargó. */
export type RefInventario = string | InventarioRef;

/** Un ingrediente (o un empaque) y cuánto consume cada unidad vendida. */
export interface LineaReceta {
  productId: RefInventario;
  qty: number;
}

/** Un producto vendible tal como lo ve el negocio. */
export interface ProductoVendibleData {
  id: string;
  /** Alias legado de `id`: el contrato HTTP y varios módulos siguen leyendo `_id`. */
  _id: string;
  sku: string;
  name: string;
  description?: string;
  /** El id, o la categoría resuelta (`null` si ya no existe) cuando el repositorio la cargó. */
  categoryId?: string | CategoriaRef | null;
  salePrice: number;
  ivaRate: IvaRate;
  ivaType: IvaType;
  tratamientoFiscal?: TratamientoFiscal;
  bolsaPlastica?: boolean;
  sourceType: CatalogSourceType;
  inventoryProductId?: RefInventario | null;
  qtyPerUnit?: number;
  recipe: LineaReceta[];
  packaging: LineaReceta[];
  laborCost: number;
  packagingCost: number;
  imageUrl?: string;
  imagePathname?: string;
  active: boolean;
  autoFromInventory: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Línea para guardar: el id del ítem de inventario como cadena. */
export interface LineaRecetaNueva {
  productId: string;
  qty: number;
}

/** Datos para crear un vendible: sin lo que pone la base. */
export type NuevoProductoVendible = Partial<
  Omit<ProductoVendibleData, 'id' | '_id' | 'createdAt' | 'updatedAt' | 'recipe' | 'packaging' | 'categoryId' | 'inventoryProductId'>
> &
  Pick<ProductoVendibleData, 'sku' | 'name'> & {
    categoryId?: string;
    inventoryProductId?: string;
    recipe?: LineaRecetaNueva[];
    packaging?: LineaRecetaNueva[];
  };

/**
 * Cambios a un vendible. Ausente (`undefined`) = no tocar; `null` = quitar el
 * campo (solo los opcionales).
 */
export interface CambiosProductoVendible {
  sku?: string;
  name?: string;
  description?: string | null;
  categoryId?: string | null;
  salePrice?: number;
  ivaRate?: IvaRate;
  ivaType?: IvaType;
  bolsaPlastica?: boolean;
  sourceType?: CatalogSourceType;
  inventoryProductId?: string | null;
  qtyPerUnit?: number | null;
  recipe?: LineaRecetaNueva[];
  packaging?: LineaRecetaNueva[];
  laborCost?: number;
  packagingCost?: number;
  imageUrl?: string | null;
  imagePathname?: string | null;
  active?: boolean;
  autoFromInventory?: boolean;
}

/** Una lista de precios en plano. */
export interface ListaPreciosItemData {
  catalogProductId: string;
  price: number;
  minQty?: number;
}

export interface ListaPreciosData {
  id: string;
  /** Alias legado de `id`. */
  _id: string;
  name: string;
  description?: string;
  discountPercent: number;
  items: ListaPreciosItemData[];
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface NuevaListaPrecios {
  name: string;
  description?: string;
  discountPercent: number;
  items: ListaPreciosItemData[];
  active: boolean;
}

export type CambiosListaPrecios = Partial<{
  name: string;
  description: string | null;
  discountPercent: number;
  items: ListaPreciosItemData[];
  active: boolean;
}>;
