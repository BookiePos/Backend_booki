import type { ProductionOrderStatus } from './production.constants';

/**
 * Tipos planos de producción (sin Mongoose ni ObjectId). Los repositorios
 * entregan y reciben esto; qué base los guarda es asunto de la infraestructura.
 * Todos los ids y referencias viajan como cadena. `_id` es el alias legado de
 * `id` que sigue leyendo el contrato HTTP.
 */

/** Un ítem de inventario resuelto dentro de una receta (solo los campos que se piden). */
export interface ProductoRef {
  _id: string;
  sku?: string;
  name?: string;
  unit?: string;
  itemType?: string;
  perishable?: boolean;
  cost?: number;
  active?: boolean;
}

/** Referencia a un ítem de inventario: su id, o el ítem resuelto si el repositorio lo cargó. */
export type RefProducto = string | ProductoRef;

/** Insumo de una receta de lote. */
export interface RecetaLineaData {
  productId: RefProducto;
  /** Cantidad por LOTE completo (no por unidad). */
  qty: number;
  note?: string;
}

/** Receta de lote (BOM): con estos insumos salen `outputQty` unidades del terminado. */
export interface RecetaLoteData {
  id: string;
  _id: string;
  productId: RefProducto;
  name: string;
  outputQty: number;
  lines: RecetaLineaData[];
  extraCost: number;
  /** Las recetas anteriores a su introducción no lo traen: "no lo escribí" es cero. */
  packagingCost?: number;
  note?: string;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface RecetaLineaNueva {
  productId: string;
  qty: number;
  note?: string;
}

export interface NuevaRecetaLote {
  productId: string;
  name: string;
  outputQty: number;
  lines: RecetaLineaNueva[];
  extraCost: number;
  packagingCost: number;
  note?: string;
  active: boolean;
}

/** Cambios de una receta (`undefined` = no tocar). */
export interface CambiosRecetaLote {
  name?: string;
  outputQty?: number;
  extraCost?: number;
  packagingCost?: number;
  note?: string;
  active?: boolean;
  lines?: RecetaLineaNueva[];
}

/** Insumo planificado de una orden. */
export interface RenglonOrdenData {
  productId: string;
  description: string;
  unit: string;
  qty: number;
  qtyConsumed: number;
  unitCost: number;
  subtotal: number;
}

export interface OrdenProduccionData {
  id: string;
  _id: string;
  number: string;
  sedeId: string;
  status: ProductionOrderStatus;
  date: string;
  bomId?: string;
  productId: string;
  productName: string;
  unit: string;
  plannedQty: number;
  producedQty: number;
  lines: RenglonOrdenData[];
  extraCost: number;
  packagingCost: number;
  materialsCost: number;
  totalCost: number;
  unitCost: number;
  lotCode?: string;
  expiresAt?: string;
  note?: string;
  createdByEmail: string;
  completedAt?: Date;
  completedByEmail?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export type NuevaOrdenProduccion = Omit<
  OrdenProduccionData,
  'id' | '_id' | 'createdAt' | 'updatedAt' | 'lotCode' | 'expiresAt' | 'completedAt' | 'completedByEmail'
>;

/** Cambios de una orden en borrador (`undefined` = no tocar). */
export interface CambiosOrdenProduccion {
  date?: string;
  note?: string;
  plannedQty?: number;
  /** Si viene, reemplaza los insumos y los costos que salen de resolverlos. */
  insumos?: {
    lines: RenglonOrdenData[];
    extraCost: number;
    packagingCost: number;
    bomId?: string;
  };
}

/** Lo que fija la reserva atómica del cierre. */
export interface CierreOrden {
  producedQty: number;
  extraCost: number;
  packagingCost: number;
  lotCode: string;
  expiresAt?: string;
  note?: string;
  completedAt: Date;
  completedByEmail: string;
  /** Cantidad descontada de cada insumo, en el orden de los renglones. */
  consumidos: number[];
}

/** El costeo real de la orden, ya con el stock movido. */
export interface CosteoOrden {
  materialsCost: number;
  totalCost: number;
  unitCost: number;
  /** Costo real de cada renglón (subtotal y unitario), en el orden de los renglones. */
  renglones: { subtotal: number; unitCost: number }[];
}

/** La última orden terminada de un producto. */
export interface UltimaOrdenTerminada {
  productId: string;
  id: string;
  number: string;
  date: string;
  completedAt?: Date;
  producedQty: number;
  unitCost: number;
  totalCost: number;
}
