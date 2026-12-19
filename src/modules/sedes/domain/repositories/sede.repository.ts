import type {
  CambiosSede,
  NuevaSede,
  ResolucionFeData,
  SedeConNit,
  SedeData,
  SedeParaChequeo,
} from '../sede';
import type { TipoResolucion } from '../../../einvoicing/domain/resolucion-tipos';

export const SEDE_REPOSITORY = Symbol('SedeRepository');

export interface OpcionesLecturaSede {
  /**
   * Trae la clave técnica de las resoluciones (cifrada y la vieja en claro).
   * Solo para quien reescribe una resolución o calcula el CUFE.
   */
  conClaves?: boolean;
}

/**
 * Sedes de la empresa activa. Nunca devuelve la clave técnica salvo con
 * `conClaves`, ni la imagen del QR en los listados.
 */
export interface SedeRepository {
  /** Un id nuevo para una sede por crear. */
  nuevoId(): string;

  /** Sedes ordenadas por código, sin la imagen del QR. `scope` limita a esos ids. */
  listar(scope?: string[] | null, opciones?: OpcionesLecturaSede): Promise<SedeData[]>;

  /** La sede, con la imagen del QR; `null` si no existe o el id no es válido. */
  buscarPorId(id: string, opciones?: OpcionesLecturaSede): Promise<SedeData | null>;

  contar(): Promise<number>;

  /** Sedes activas (las que no están marcadas `active: false`). */
  contarActivas(): Promise<number>;

  /** Perfil mínimo de cada sede para el chequeo fiscal, por código. */
  listarParaChequeoFiscal(scope?: string[] | null): Promise<SedeParaChequeo[]>;

  /** Las demás sedes con NIT, con lo que alimenta al emisor fiscal. */
  listarConNitSalvo(sedeId: string): Promise<SedeConNit[]>;

  /** Ids de las sedes enlazadas a ese emisor fiscal. */
  idsDelEmisor(emisorId: string): Promise<string[]>;

  /** Enlaza la sede a su emisor fiscal (una escritura, sin tocar lo demás). */
  enlazarEmisor(sedeId: string, emisorId: string): Promise<void>;

  /** @throws SedeCodigoDuplicadoError si el código ya existe. */
  crear(id: string, datos: NuevaSede): Promise<SedeData>;

  /**
   * Aplica los cambios y guarda. `null` si la sede no existe.
   * @throws SedeCodigoDuplicadoError si el código nuevo ya existe.
   */
  guardar(id: string, cambios: CambiosSede): Promise<SedeData | null>;

  /** Reemplaza la resolución de ese tipo (la de factura, o la de su tipo en `resolucionesFe`). */
  guardarResolucion(id: string, tipo: TipoResolucion, resolucion: ResolucionFeData): Promise<void>;
}
