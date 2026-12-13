import type { SecretoCifrado } from '../../../shared/crypto/secretos';
import type { TipoResolucion } from '../../einvoicing/domain/resolucion-tipos';
import type { RegimenRenta, ResponsabilidadFiscal, TipoPersona } from './sede.constants';

/**
 * Tipos planos de la sede (sin Mongoose ni ObjectId). Los repositorios
 * entregan y reciben esto; qué base los guarda es asunto de la infraestructura.
 */

/** Resolución de numeración DIAN guardada en la sede. */
export interface ResolucionFeData {
  tipoDocumento?: TipoResolucion;
  numero?: string;
  fechaResolucion?: Date;
  prefijo?: string;
  rangoDesde?: number;
  rangoHasta?: number;
  vigenciaDesde?: Date;
  vigenciaHasta?: Date;
  /** Campo viejo, en claro. Solo viene con `conClaves`. */
  claveTecnica?: string;
  /** Clave cifrada. Solo viene con `conClaves`. */
  claveTecnicaCifrada?: SecretoCifrado;
  /** Hay clave guardada: lo único de la clave que ve la interfaz. */
  tieneClaveTecnica?: boolean;
  corteTalonario?: number;
}

export interface CobroDigitalData {
  qrLlave?: string;
  qrImagen?: string;
  qrTitular?: string;
  conImagen?: boolean;
}

export interface PuntoVentaData {
  placa: string;
  ubicacion?: string;
  tipo?: string;
}

/** Una sede tal como la ve el negocio. */
export interface SedeData {
  id: string;
  /**
   * Alias legado de `id`: las respuestas HTTP y varios módulos siguen leyendo
   * `_id`. Desaparece cuando se retire el contrato viejo.
   */
  _id: string;
  code: string;
  name: string;
  businessName?: string;
  address?: string;
  nit?: string;
  phone?: string;
  legalNote?: string;
  nitDv?: string;
  tipoPersona?: TipoPersona;
  responsabilidadFiscal?: ResponsabilidadFiscal;
  responsableIva?: boolean;
  responsableInc?: boolean;
  franquicia?: boolean;
  regimenRenta?: RegimenRenta;
  granContribuyente?: boolean;
  ciiu?: string;
  departamento?: string;
  ciudad?: string;
  emailFacturacion?: string;
  /** Emisor fiscal (uno por NIT) al que pertenece la sede. */
  emisorId?: string;
  resolucionFe?: ResolucionFeData | null;
  resolucionesFe?: ResolucionFeData[];
  puntosVenta?: PuntoVentaData[];
  cobroDigital?: CobroDigitalData;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Datos para crear una sede (el id lo fija quien crea: la clave técnica se cifra atada a él). */
export type NuevaSede = Omit<SedeData, '_id' | 'createdAt' | 'updatedAt' | 'active'> & { active?: boolean };

/**
 * Cambios a una sede. Una clave presente con valor `undefined` BORRA el campo;
 * una clave ausente no lo toca.
 */
export type CambiosSede = {
  [K in keyof Omit<SedeData, 'id' | '_id' | 'createdAt' | 'updatedAt'>]?: SedeData[K] | null | undefined;
};

/** Lo que el chequeo fiscal necesita de cada sede. */
export interface SedeParaChequeo {
  id: string;
  name: string;
  responsableInc?: boolean;
  franquicia?: boolean;
  tipoPersona?: TipoPersona;
}

/** Otra sede con NIT, solo con lo que alimenta al emisor (ni resoluciones ni claves). */
export interface SedeConNit {
  id: string;
  name: string;
  businessName?: string;
  nit?: string;
  nitDv?: string;
  tipoPersona?: string;
  responsabilidadFiscal?: string;
  responsableIva?: boolean;
  responsableInc?: boolean;
  franquicia?: boolean;
  granContribuyente?: boolean;
  regimenRenta?: string;
  ciiu?: string;
  address?: string;
  departamento?: string;
  ciudad?: string;
  phone?: string;
  emailFacturacion?: string;
}

/** Ya existe una sede con ese código (índice único). */
export class SedeCodigoDuplicadoError extends Error {
  constructor(readonly code: string) {
    super(`Ya existe una sede con el código ${code}`);
    this.name = 'SedeCodigoDuplicadoError';
  }
}

/** Ya existe un emisor fiscal con ese NIT (índice único). */
export class EmisorDuplicadoError extends Error {
  constructor() {
    super('Ya existe un emisor fiscal con ese NIT');
    this.name = 'EmisorDuplicadoError';
  }
}
