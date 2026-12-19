import type {
  CambiosRecetaLote,
  NuevaRecetaLote,
  RecetaLoteData,
} from '../produccion';

export const RECETA_LOTE_REPOSITORY = Symbol('RecetaLoteRepository');

/** Recetas de lote (BOM) de la empresa activa. Una por terminado. */
export interface RecetaLoteRepository {
  /** Con terminado e insumos resueltos (`productId` pasa a ser el ítem), por nombre. */
  listarConRefs(incluirInactivas: boolean): Promise<RecetaLoteData[]>;

  /** Con terminado e insumos resueltos. `null` si no existe o el id no es válido. */
  buscarConRefs(id: string): Promise<RecetaLoteData | null>;

  /** Sin resolver referencias. `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<RecetaLoteData | null>;

  /** Receta vigente (activa) de un terminado, sin resolver referencias. */
  buscarVigentePorProducto(productId: string): Promise<RecetaLoteData | null>;

  /** ¿El terminado ya tiene receta (activa o no)? */
  existeParaProducto(productId: string): Promise<boolean>;

  crear(nueva: NuevaRecetaLote): Promise<RecetaLoteData>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: CambiosRecetaLote): Promise<RecetaLoteData | null>;

  eliminar(id: string): Promise<void>;
}
