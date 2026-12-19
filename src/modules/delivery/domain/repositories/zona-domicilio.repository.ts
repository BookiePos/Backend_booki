import type {
  CambiosZonaDomicilio,
  NuevaZonaDomicilio,
  ZonaDomicilioData,
} from '../zona-domicilio';

export const ZONA_DOMICILIO_REPOSITORY = Symbol('ZonaDomicilioRepository');

/** Zonas de domicilio por sede. */
export interface ZonaDomicilioRepository {
  /** De la sede, por tarifa y luego nombre; `soloActivas` deja las vigentes. */
  listarDeSede(sedeId: string, soloActivas: boolean): Promise<ZonaDomicilioData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<ZonaDomicilioData | null>;

  crear(nueva: NuevaZonaDomicilio): Promise<ZonaDomicilioData>;

  /** `null` si no existe. */
  actualizar(id: string, cambios: CambiosZonaDomicilio): Promise<ZonaDomicilioData | null>;
}
