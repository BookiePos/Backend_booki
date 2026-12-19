import type { SupplierDocType } from '../supplier.constants';
import type { CambiosProveedor, NuevoProveedor, ProveedorData } from '../supplier';

export const PROVEEDOR_REPOSITORY = Symbol('ProveedorRepository');

/** Proveedores de la empresa activa. El par tipo y número de documento es único. */
export interface ProveedorRepository {
  /** Por nombre; `soloActivos` deja los vigentes. */
  listar(soloActivos: boolean): Promise<ProveedorData[]>;

  /** Todos los de ese tipo de documento (el número se compara en el servicio, sobre dígitos). */
  listarPorTipoDocumento(docType: SupplierDocType): Promise<ProveedorData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<ProveedorData | null>;

  /** @throws ProveedorDuplicadoError si el documento ya existe. */
  crear(nuevo: NuevoProveedor): Promise<ProveedorData>;

  /**
   * Aplica los cambios y guarda. `null` si no existe.
   * @throws ProveedorDuplicadoError si el documento nuevo choca con otro.
   */
  actualizar(id: string, cambios: CambiosProveedor): Promise<ProveedorData | null>;
}
