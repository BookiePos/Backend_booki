import type { CambiosCliente, ClienteData, NuevoCliente } from '../customer';

export const CLIENTE_REPOSITORY = Symbol('ClienteRepository');

/** Clientes de la empresa activa. El par tipo y número de documento es único. */
export interface ClienteRepository {
  /**
   * Por nombre, hasta `limite`. `busqueda` (texto literal, sin regex) casa sin
   * distinguir mayúsculas con nombre, documento o teléfono.
   */
  listar(filtro: { busqueda?: string; incluirInactivos: boolean }, limite: number): Promise<ClienteData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<ClienteData | null>;

  /** @throws ClienteDuplicadoError si el documento ya existe. */
  crear(nuevo: NuevoCliente): Promise<ClienteData>;

  /** Aplica los cambios y guarda. `null` si no existe. */
  actualizar(id: string, cambios: CambiosCliente): Promise<ClienteData | null>;
}
