import type { SecretoCifrado } from '../../../../shared/crypto/secretos';
import type { DatosEmisor } from '../emisor-fiscal';

export const EMISOR_FISCAL_REPOSITORY = Symbol('EmisorFiscalRepository');

/**
 * Emisor fiscal (uno por NIT) como objeto plano. Los secretos cifrados
 * (`facturaPin`, `nominaPin`, `certPasswordCifrada`) solo vienen cuando se
 * piden con `conSecretos`; sin eso no están ni como clave.
 */
export interface EmisorFiscalData {
  id: string;
  /** Alias legado de `id`. */
  _id: string;
  razonSocial?: string;
  nit: string;
  nitNorm: string;
  nitDv?: string;
  tipoPersona?: string;
  responsabilidadFiscal?: string;
  responsableIva?: boolean;
  responsableInc?: boolean;
  franquicia?: boolean;
  granContribuyente?: boolean;
  regimenRenta?: string;
  ciiu?: string;
  direccion?: string;
  departamento?: string;
  ciudad?: string;
  municipioDane?: string;
  telefono?: string;
  emailFacturacion?: string;
  domicilioManual?: boolean;
  tipoAmbiente: string;
  habilitado: boolean;
  habilitadoNomina?: boolean;
  facturaSoftwareId?: string;
  facturaPin?: SecretoCifrado;
  facturaTestSetId?: string;
  facturaSetAprobadoAt?: Date;
  posSetAprobadoAt?: Date;
  nominaSoftwareId?: string;
  nominaPin?: SecretoCifrado;
  nominaTestSetId?: string;
  certPath?: string;
  certVenceAt?: Date;
  certTitular?: string;
  certPasswordCifrada?: SecretoCifrado;
  certHuella?: string;
  certAviso?: string;
  certAvisoAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Emisores fiscales de la empresa activa. */
export interface EmisorFiscalRepository {
  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string, opciones?: { conSecretos?: boolean }): Promise<EmisorFiscalData | null>;

  buscarPorNit(nitNorm: string): Promise<EmisorFiscalData | null>;

  /** Crea el emisor con los datos de la sede. Un choque del índice único se relanza tal cual. */
  crear(datos: DatosEmisor): Promise<EmisorFiscalData>;

  /** Pone y quita campos (una escritura). Sin nada que cambiar no escribe. */
  actualizar(id: string, poner: Record<string, unknown>, quitar?: readonly string[]): Promise<void>;

  /** Marca el set aprobado, solo si el emisor sigue en habilitación (ambiente 2). */
  marcarSetAprobado(id: string, poner: Record<string, unknown>): Promise<void>;

  /** Cuántos emisores emiten: habilitados o con TestSetId de factura. */
  contarQueEmiten(): Promise<number>;

  /**
   * Fija el certificado nuevo solo si el emisor sigue con el certificado que
   * había al leer (`certPathAnterior`, `null` si no tenía). `true` si escribió.
   */
  reemplazarCertificado(
    id: string,
    certPathAnterior: string | null,
    poner: Record<string, unknown>,
    quitar: readonly string[],
  ): Promise<boolean>;

  /** La ruta del certificado vigente (solo ese campo). */
  certPathDe(id: string): Promise<string | undefined>;

  /** Pone el aviso del certificado (con su fecha) o, con `null`, lo quita. */
  marcarAvisoCertificado(id: string, aviso: string | null, ahora: Date): Promise<void>;

  /** Los emisores con certificado: id, vencimiento y aviso. */
  listarConCertificado(): Promise<Pick<EmisorFiscalData, 'id' | 'certVenceAt' | 'certAviso'>[]>;
}
