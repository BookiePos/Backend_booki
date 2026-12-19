import type { DianStatus } from './einvoicing.constants';

/**
 * Documento soporte de nómina electrónica (102 o 103) como objeto plano. Las
 * referencias (`sedeId`, `empleado.employeeId`, `predecesor.documentId`,
 * `raizId`) llegan como cadena; `_id` es el alias legado de `id`.
 */
export interface DocumentoNominaData {
  id: string;
  /** Alias legado de `id`. */
  _id: string;
  sedeId: string;
  emisor: { name?: string; nit?: string; nitNorm?: string; nitDv?: string };
  empleado: { employeeId?: string; docType?: string; docNumber?: string; name?: string };
  periodo: string;
  tipoXml: '102' | '103';
  tipoNota?: 1 | 2;
  prefix: string;
  number: number;
  fullNumber: string;
  issueDate: string;
  issueTime: string;
  tipoAmbiente: '1' | '2';
  cune: string;
  totales?: { devengadosCentavos?: number; deduccionesCentavos?: number; comprobanteCentavos?: number };
  predecesor?: { documentId?: string; numero?: string; cune?: string; fecha?: string };
  vigente: boolean;
  raizId?: string;
  superado?: boolean;
  pendienteCierrePredecesor?: boolean;
  ocupaPredecesor?: boolean;
  dianStatus: DianStatus;
  xmlPath?: string;
  trackId?: string;
  zipKey?: string;
  respuestaDian?: Record<string, unknown>;
  rechazoMotivo?: string;
  intentos?: number;
  enviadoAt?: Date;
  reconsultadoAt?: Date;
  bloqueoTransmision?: string;
  bloqueoHasta?: Date;
  ultimoIntentoSinRed?: Record<string, unknown>;
  createdByEmail: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * Llave de idempotencia de un documento de nómina: el 102 vigente de
 * (empleador, mes, trabajador) o el 103 vigente de (empleador, predecesor, tipo de nota).
 */
export type IdentidadDocumentoNomina =
  | { clase: 'individual'; tipoXml: '102' | '103'; nitNorm: string; periodo: string; docNumber: string }
  | { clase: 'ajuste'; tipoXml: '102' | '103'; nitNorm: string; predecesorCune: string; tipoNota: number };

/** Lo que la nómina (colilla, pagos) lee de un documento aceptado del trabajador. */
export type DocumentoNominaAceptado = Pick<
  DocumentoNominaData,
  'id' | '_id' | 'tipoXml' | 'tipoNota' | 'fullNumber' | 'cune' | 'superado' | 'raizId' | 'predecesor'
>;
