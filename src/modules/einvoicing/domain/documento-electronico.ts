import type { TipoContingencia } from './contingencia';
import type { DianStatus, DocType } from './einvoicing.constants';

/**
 * Documento electrónico (factura, POS, notas) tal como lo leen los servicios:
 * objeto plano, sin Mongoose. Toda referencia (`sedeId`, `saleId`,
 * `referenceId`...) llega como cadena; `_id` es el alias legado de `id` que
 * todavía leen el contrato HTTP y otros módulos.
 */
export interface DocEmisorData {
  name?: string;
  nit?: string;
  nitNorm?: string;
  nitDv?: string;
  tipoPersona?: string;
  responsabilidadFiscal?: string;
  ciiu?: string;
  address?: string;
  departamento?: string;
  ciudad?: string;
  phone?: string;
  email?: string;
}

export interface DocAdquirienteData {
  docType?: string;
  docNumber?: string;
  name?: string;
  phone?: string;
  email?: string;
  nitDv?: string;
  tipoPersona?: string;
  responsabilidades?: string[];
  regimen?: string;
  municipioDane?: string;
  address?: string;
}

export interface DocLineaData {
  code?: string;
  description: string;
  qty: number;
  unitCode: string;
  unitPrice: number;
  discountAmount: number;
  base: number;
  ivaRate: number;
  ivaAmount: number;
  taxScheme?: string;
  taxRate?: number;
  taxAmount?: number;
  perUnitTax?: { codigo: string; unidades: number; valorUnitario: number; valor: number };
  total: number;
  refKey?: string;
  sinCantidad?: boolean;
}

export interface DocAsignacionData {
  referenceId: string;
  saleId?: string;
  refKey: string;
  taxScheme?: string;
  taxRate: number;
  base: number;
  taxAmount: number;
}

export interface DocCargoData {
  chargeIndicator: boolean;
  reason: string;
  amount: number;
}

export interface DocResolucionData {
  numero?: string;
  prefijo?: string;
  rangoDesde?: number;
  rangoHasta?: number;
  vigenciaDesde?: Date;
  vigenciaHasta?: Date;
}

export interface DocContingenciaData {
  tipo: TipoContingencia;
  declaradaAt: Date;
  superadaAt?: Date;
  restablecidoAt?: Date;
  referencia?: { id: string; fecha: string };
  intentos?: number;
  cerradaAt?: Date;
  xmlOriginalPath?: string;
  enviosXml?: number;
  enviosXmlConRespuesta?: number;
  noAplico?: boolean;
  motivoNoAplico?: string;
}

export interface DocumentoElectronicoData {
  id: string;
  /** Alias legado de `id`. */
  _id: string;
  type: DocType;
  saleId?: string;
  sedeId: string;
  prefix?: string;
  number: number;
  fullNumber: string;
  issueDate: string;
  issueTime: string;
  emisor?: DocEmisorData;
  adquiriente?: DocAdquirienteData;
  lines: DocLineaData[];
  taxableBase: number;
  ivaTotal: number;
  taxExclusiveAmount?: number;
  incTotal?: number;
  icaTotal?: number;
  bagTaxTotal?: number;
  taxInclusiveAmount?: number;
  charges?: DocCargoData[];
  chargeTotal?: number;
  payableAmount?: number;
  tipoAmbiente?: string;
  aviso?: string;
  discountTotal: number;
  total: number;
  formaPago: string;
  medioPago?: string;
  resolution?: DocResolucionData;
  ventaFiscal?: string;
  cajaVenta?: { placa?: string; ubicacion?: string; tipo?: string; cajero?: string; codigoVenta?: string };
  fabricante?: { nombreApellido?: string; razonSocial?: string; nit?: string; nombreSoftware?: string };
  pagos?: { metodo: string; monto: number; formaPago: string; tipoTarjeta?: string; canal?: string; vence?: string }[];
  reason?: string;
  referenceNumber?: string;
  referenceCufe?: string;
  referenceId?: string;
  discrepancyCode?: string;
  referenceIssueDate?: string;
  referenceScheme?: string;
  referenceType?: string;
  origenNota?: string;
  notaDeVenta?: string;
  period?: { desde: string; hasta: string };
  asignaciones?: DocAsignacionData[];
  candadoNotas?: { token: string; hasta: Date };
  cufe?: string;
  qrUrl?: string;
  signature?: string;
  dianStatus: DianStatus;
  technicalProvider?: string;
  xmlUrl?: string;
  trackId?: string;
  zipKey?: string;
  respuestaDian?: Record<string, unknown>;
  xmlPath?: string;
  pdfPath?: string;
  attachedPath?: string;
  entregaDian?: Record<string, unknown>;
  correoEntrega?: Record<string, unknown>;
  entregaContingencia?: Record<string, unknown>;
  rechazoMotivo?: string;
  intentos?: number;
  enviosConRespuesta?: number;
  enviadoAt?: Date;
  reconsultadoAt?: Date;
  bloqueoTransmision?: string;
  ultimoIntentoSinRed?: Record<string, unknown>;
  bloqueoHasta?: Date;
  contingencia?: DocContingenciaData;
  createdByEmail: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * Documento por crear: los campos del esquema, con las referencias como cadena
 * (o ya como id). El repositorio las guarda como las guardaba el servicio.
 */
export type NuevoDocumentoElectronico = Record<string, unknown>;

/**
 * Cambio atómico sobre un documento ya guardado: qué poner (rutas con punto
 * permitidas), qué sumar y qué quitar, en UNA escritura. Tiene la forma de los
 * operadores de la base (`$set`, `$inc`, `$unset`) y el repositorio lo
 * aplica tal cual.
 */
export interface CambioDocumento {
  $set?: Record<string, unknown>;
  $inc?: Record<string, number>;
  $unset?: Record<string, '' | 1>;
}

/** Fila de una cola (reconsulta, contingencia): el id y cuándo se revisó por última vez. */
export interface FilaColaDocumento {
  id: string;
  reconsultadoAt?: Date | string | null;
}
