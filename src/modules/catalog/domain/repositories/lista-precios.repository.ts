import type { CambiosListaPrecios, ListaPreciosData, NuevaListaPrecios } from '../producto-vendible';

export const LISTA_PRECIOS_REPOSITORY = Symbol('ListaPreciosRepository');

/** Listas de precios (mayorista, detal, distribuidor). */
export interface ListaPreciosRepository {
  /** Por nombre; `soloActivas` deja las vigentes. */
  listar(soloActivas: boolean): Promise<ListaPreciosData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<ListaPreciosData | null>;

  crear(nueva: NuevaListaPrecios): Promise<ListaPreciosData>;

  /** `null` si no existe. */
  actualizar(id: string, cambios: CambiosListaPrecios): Promise<ListaPreciosData | null>;
}
