import type { DatosEmisor } from '../../../einvoicing/domain/emisor-fiscal';

export const EMISOR_DE_SEDE_REPOSITORY = Symbol('EmisorDeSedeRepository');

/** El emisor fiscal visto desde la sede: identidad, contacto y si el domicilio es manual. */
export interface EmisorDeSede extends Partial<DatosEmisor> {
  id: string;
  nitNorm: string;
  domicilioManual?: boolean;
}

/**
 * Emisor fiscal (uno por NIT) que la sede mantiene al día. No toca
 * credenciales, certificado, ambiente ni `habilitado`.
 */
export interface EmisorDeSedeRepository {
  buscarPorId(id: string): Promise<EmisorDeSede | null>;

  buscarPorNit(nitNorm: string): Promise<EmisorDeSede | null>;

  /**
   * Crea el emisor solo con los datos de la sede (sin configuración).
   * @throws EmisorDuplicadoError si otro lo creó a la vez.
   */
  crear(datos: DatosEmisor): Promise<EmisorDeSede>;

  /** Pone y quita campos del emisor, solo si sigue siendo de ese NIT. */
  actualizarDatos(
    id: string,
    nitNorm: string,
    poner: Partial<DatosEmisor>,
    quitar: readonly string[],
  ): Promise<void>;
}
