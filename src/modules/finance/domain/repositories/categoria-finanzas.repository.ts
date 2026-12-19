import type {
  CambiosCategoriaFinanzas,
  CategoriaFinanzasData,
  NuevaCategoriaFinanzas,
} from '../finanzas';

export const CATEGORIA_FINANZAS_REPOSITORY = Symbol('CategoriaFinanzasRepository');

/** Categorías de gasto/ingreso de la empresa activa. */
export interface CategoriaFinanzasRepository {
  /** Cuántas categorías `system` hay (para sembrar la primera vez). */
  contarDelSistema(): Promise<number>;

  /** Inserta las categorías base, de una vez. */
  sembrar(categorias: NuevaCategoriaFinanzas[]): Promise<void>;

  /** Por naturaleza y nombre. */
  listar(): Promise<CategoriaFinanzasData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<CategoriaFinanzasData | null>;

  crear(nueva: NuevaCategoriaFinanzas): Promise<CategoriaFinanzasData>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: CambiosCategoriaFinanzas): Promise<CategoriaFinanzasData | null>;
}
