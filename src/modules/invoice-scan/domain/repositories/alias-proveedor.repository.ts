import type { AliasProveedorData, NuevoAliasProveedor } from '../factura-escaneada';

export const ALIAS_PROVEEDOR_REPOSITORY = Symbol('AliasProveedorRepository');

/** Nombres que cada proveedor da a los productos. (proveedor, texto) es único. */
export interface AliasProveedorRepository {
  /**
   * Recuerda el cruce: crea el nombre o, si ya existía, lo apunta al producto,
   * suma un uso y refresca la fecha. Un `contenido` ausente no borra el ya
   * aprendido.
   */
  registrar(datos: {
    supplierId: string;
    rawText: string;
    textoOriginal: string;
    productId: string;
    contenido?: number;
  }): Promise<void>;

  /** Los más recientemente usados primero, hasta 500. */
  listar(filtro: { productId?: string; supplierId?: string }): Promise<AliasProveedorData[]>;

  /** Todos los de un proveedor. */
  listarDeProveedor(supplierId: string): Promise<AliasProveedorData[]>;

  buscarPorProveedorYTexto(supplierId: string, rawText: string): Promise<AliasProveedorData | null>;

  crear(datos: NuevoAliasProveedor): Promise<AliasProveedorData>;

  /** `false` si el nombre ya no existe. `contenido` `null` lo quita. */
  actualizar(id: string, cambios: { productId?: string; contenido?: number | null }): Promise<boolean>;

  /** `false` si no existía. */
  eliminar(id: string): Promise<boolean>;
}
