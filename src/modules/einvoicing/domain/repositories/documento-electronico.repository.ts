import type { ContingenciaDocumento } from '../contingencia';
import type { DianStatus } from '../einvoicing.constants';
import type {
  CambioDocumento,
  DocumentoElectronicoData,
  FilaColaDocumento,
  NuevoDocumentoElectronico,
} from '../documento-electronico';

export const DOCUMENTO_ELECTRONICO_REPOSITORY = Symbol('DocumentoElectronicoRepository');

export interface OpcionesLecturaDocumento {
  /** Sin `respuestaDian.applicationResponse` (el XML de la DIAN, hasta ~1 MB). */
  sinApplicationResponse?: boolean;
}

/**
 * Documentos electrónicos (factura, POS, notas) de la empresa activa. Las
 * escrituras condicionadas (bloqueos, candados, reservas) son UNA operación
 * atómica en la base: nadie lee, decide y escribe por separado.
 */
export interface DocumentoElectronicoRepository {
  // ── Emisión ───────────────────────────────────────────────────────────────

  /**
   * Inserta el documento. Un choque de índice único se relanza TAL CUAL (el
   * servicio lo clasifica con `tipoDeChoque`).
   */
  crear(datos: NuevoDocumentoElectronico): Promise<DocumentoElectronicoData>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string, opciones?: OpcionesLecturaDocumento): Promise<DocumentoElectronicoData | null>;

  /** Los de una sede, más recientes primero, sin el XML de la DIAN. */
  listarDeSede(sedeId: string, limite: number): Promise<DocumentoElectronicoData[]>;

  /** Mayor número emitido para (NIT, prefijo): `nitNorm` en los nuevos, `nit` tal cual en los viejos. 0 si no hay. */
  mayorNumeroEmitido(prefijo: string | null, nitNorm: string, nit: string | undefined): Promise<number>;

  /** De esos ids, los que son de contingencia. */
  idsDeContingencia(ids: readonly string[]): Promise<string[]>;

  /**
   * `referenceId` (como cadena) de cada nota crédito/débito aún no aceptada que
   * referencia a alguno de esos ids. Filtra con el id como CADENA, igual que lo
   * hacía el servicio.
   */
  referenciasDeNotasNoAceptadas(ids: readonly string[]): Promise<string[]>;

  /** El documento de la venta de ese tipo, si lo hay. */
  buscarDeVenta(saleId: string, tipo: string): Promise<DocumentoElectronicoData | null>;

  /** El documento de la venta de alguno de esos tipos (el primero que devuelva la base). */
  buscarDeVentaEntre(saleId: string, tipos: readonly string[]): Promise<DocumentoElectronicoData | null>;

  /** El más reciente de la venta de alguno de esos tipos. */
  ultimoDeVentaEntre(saleId: string, tipos: readonly string[]): Promise<DocumentoElectronicoData | null>;

  /** El que tiene la llave de exclusión `ventaFiscal` de esa venta. */
  buscarVigenteDeVenta(saleId: string): Promise<DocumentoElectronicoData | null>;

  /** La nota de esa operación (`origenNota`). */
  buscarPorOrigenNota(origen: string, opciones?: OpcionesLecturaDocumento): Promise<DocumentoElectronicoData | null>;

  /** Libera la llave de una nota rechazada (solo si sigue rechazada y con esa llave). */
  liberarOrigenRechazado(id: string, origen: string, nuevoOrigen: string): Promise<void>;

  /** Notas crédito no rechazadas que acreditan a ese documento (con referencia o por asignación). */
  notasCreditoVivasDe(documentoId: string): Promise<DocumentoElectronicoData[]>;

  /** Facturas no rechazadas del adquiriente en la sede y el periodo, la más reciente primero. */
  facturasDelAdquiriente(f: { sedeId: string; docNumbers: readonly string[]; desde: string; hasta: string }): Promise<
    DocumentoElectronicoData[]
  >;

  /** Toma el candado de notas si está libre o vencido. `true` si lo tomó. */
  tomarCandadoNotas(id: string, token: string, hasta: Date, ahora: Date): Promise<boolean>;

  /** Suelta el candado si sigue siendo de ese token. `false` si ya no lo era. */
  soltarCandadoNotas(id: string, token: string): Promise<boolean>;

  // ── Transmisión ───────────────────────────────────────────────────────────

  /** Cola de la reconsulta (`filtroColaReconsulta`), la menos reconsultada primero. */
  colaReconsulta(ahora: Date, tiposSinContingencia: readonly string[], tope: number): Promise<FilaColaDocumento[]>;

  /** Notas en `draft` colgadas (`filtroNotasDraftColgadas`), con su referencia. */
  notasDraftColgadas(ahora: Date, tope: number): Promise<(FilaColaDocumento & { referenceId?: string })[]>;

  /** La contingencia del documento (solo ese campo). */
  contingenciaDe(id: string): Promise<{ contingencia?: { tipo?: string } } | null>;

  /** Estado, contingencia y número del documento. */
  resumenDe(id: string): Promise<{ dianStatus?: string; contingencia?: { tipo?: string }; fullNumber?: string } | null>;

  /** Pasa el documento al final de su cola. */
  marcarReconsultado(id: string): Promise<void>;

  /**
   * Toma el bloqueo de transmisión si el estado no cambió y nadie lo tiene
   * vigente. Devuelve el documento ya bloqueado, o `null`.
   */
  tomarBloqueo(id: string, estado: DianStatus, bloqueo: string, hasta: Date, ahora: Date): Promise<DocumentoElectronicoData | null>;

  soltarBloqueo(id: string, bloqueo: string): Promise<void>;

  /** Aplica el cambio solo si sigue en `desde` y el bloqueo es ese. Devuelve el documento ya cambiado, o `null`. */
  escribirConBloqueo(id: string, desde: DianStatus, bloqueo: string, cambio: CambioDocumento): Promise<DocumentoElectronicoData | null>;

  /**
   * Anota por qué no salió a la red, sin mover el estado: con bloqueo, solo si
   * sigue siendo ese; sin él, solo si nadie está transmitiendo.
   */
  anotarSinRed(id: string, estado: DianStatus, ultimoIntentoSinRed: Record<string, unknown>, bloqueo?: string): Promise<void>;

  /** Notas (crédito o débito) aún no aceptadas de ese documento, en orden de creación. */
  notasPendientesDe(documentoId: string): Promise<DocumentoElectronicoData[]>;

  /** Cuántas notas de ese documento siguen sin aceptar. */
  contarNotasAbiertasDe(documentoId: string): Promise<number>;

  /** Cierra la contingencia de un documento aceptado. */
  cerrarContingencia(id: string, cerradaAt: Date): Promise<void>;

  /** Cola de contingencia sin cerrar y sin bloqueo vigente, la menos reconsultada primero. */
  colaContingencia(ahora: Date, limite: number): Promise<string[]>;

  // ── Entrega y correo ──────────────────────────────────────────────────────

  /** Pone rutas y `entregaDian`, solo si el documento sigue aceptado. */
  marcarEntrega(id: string, poner: Record<string, unknown>): Promise<void>;

  /**
   * Reserva la entrega de la 04: sin reserva previa, si no existe; con una
   * vista (`reservadaAt`), solo si es la misma y aún no hay archivos.
   * `true` si la tomó.
   */
  reservarEntregaContingencia(id: string, reservadaVista: Date | string | undefined, ahora: Date): Promise<boolean>;

  /** Pone los archivos de la entrega de la 04, solo si sigue en contingencia. */
  marcarArchivosContingencia(id: string, poner: Record<string, unknown>): Promise<void>;

  /** Reserva un correo de la 04 (condicionado al `correoAt` visto). `true` si lo tomó. */
  reservarCorreoContingencia(id: string, correoAtVisto: Date | string | undefined, ahora: Date): Promise<boolean>;

  marcarCorreoContingencia(id: string, enviado: boolean | 'ambiguo'): Promise<void>;

  /** Reserva un envío de correo: aceptado, bajo el tope y pasada la espera. `true` si lo tomó. */
  reservarEnvioCorreo(id: string, ahora: Date, maxEnvios: number, esperaMs: number): Promise<boolean>;

  /** Devuelve un envío reservado que no salió. */
  devolverEnvioCorreo(id: string): Promise<void>;

  anotarCorreoEnviado(id: string, correo: { ultimoPara: string; personalizado: boolean; ultimoId: string | null }): Promise<void>;

  // ── Barridos ──────────────────────────────────────────────────────────────

  contarContingenciasAbiertas(): Promise<number>;

  /** Las abiertas más viejas (por declaración), con número, estado y contingencia. */
  contingenciasAbiertas(tope: number): Promise<
    { id?: string; fullNumber?: string; dianStatus?: string; contingencia?: ContingenciaDocumento }[]
  >;

  /** Notas rechazadas de esos documentos. */
  notasRechazadasDe(ids: readonly string[], tope: number): Promise<{ fullNumber?: string; referenceNumber?: string }[]>;

  /** Notas en `draft` creadas antes de `limite`. */
  contarNotasDraftAntesDe(limite: Date): Promise<number>;

  /** Números de las notas en `draft` más viejas creadas antes de `limite`. */
  numerosNotasDraftAntesDe(limite: Date, muestra: number): Promise<(string | undefined)[]>;
}
