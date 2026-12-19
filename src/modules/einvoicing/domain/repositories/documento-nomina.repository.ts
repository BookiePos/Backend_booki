import type { DianStatus } from '../einvoicing.constants';
import type { CambioDocumento, FilaColaDocumento } from '../documento-electronico';
import type {
  DocumentoNominaAceptado,
  DocumentoNominaData,
  IdentidadDocumentoNomina,
} from '../documento-nomina';

export const DOCUMENTO_NOMINA_REPOSITORY = Symbol('DocumentoNominaRepository');

/**
 * Documentos de nómina electrónica de la empresa activa. Los bloqueos y el
 * veredicto se escriben con UNA operación condicionada; los choques de índice
 * único (consecutivo, 102 vigente, 103 por predecesor) se relanzan tal cual.
 */
export interface DocumentoNominaRepository {
  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<DocumentoNominaData | null>;

  /** El documento vigente con esa llave de idempotencia. */
  buscarPorIdentidad(ident: IdentidadDocumentoNomina): Promise<DocumentoNominaData | null>;

  /** El documento de ese empleador con ese CUNE. */
  buscarPorCune(nitNorm: string, cune: string): Promise<DocumentoNominaData | null>;

  /** El 103 que hoy ocupa ese predecesor (en curso o aceptado). */
  ajusteQueOcupa(nitNorm: string, predecesorCune: string): Promise<DocumentoNominaData | null>;

  /** Inserta el documento. Un choque de índice único se relanza tal cual. */
  crear(datos: Record<string, unknown>): Promise<DocumentoNominaData>;

  /** Cola de la reconsulta (`filtroColaReconsulta`): ids, el menos reconsultado primero. */
  colaReconsulta(ahora: Date, limite: number): Promise<FilaColaDocumento[]>;

  marcarReconsultado(id: string): Promise<void>;

  /** Toma el bloqueo si el estado no cambió y nadie lo tiene vigente. `null` si no. */
  tomarBloqueo(id: string, estado: DianStatus, bloqueo: string, hasta: Date, ahora: Date): Promise<DocumentoNominaData | null>;

  soltarBloqueo(id: string, bloqueo: string): Promise<void>;

  /** Aplica el cambio solo si sigue en `desde` y el bloqueo es ese. `null` si no. */
  escribirConBloqueo(id: string, desde: DianStatus, bloqueo: string, cambio: CambioDocumento): Promise<DocumentoNominaData | null>;

  /** Aplica el veredicto solo si sigue en vuelo (`sent`) y, si se da, con ese bloqueo. `null` si no. */
  aplicarVeredicto(id: string, bloqueo: string | undefined, cambio: CambioDocumento): Promise<DocumentoNominaData | null>;

  /** Anota por qué no salió a la red, sin mover el estado (como la factura). */
  anotarSinRed(id: string, estado: DianStatus, ultimoIntentoSinRed: Record<string, unknown>, bloqueo?: string): Promise<void>;

  /** Eliminar aceptado: toda la cadena (raíz y sus 103) deja de ser vigente. */
  cerrarCadena(raizId: string): Promise<void>;

  /** Reemplazar aceptado: el predecesor queda superado y, si es un 103, deja de ser vigente. */
  superarPredecesor(predecesorId: string): Promise<void>;

  /** La cadena ya quedó cerrada: quita la marca pendiente. */
  quitarPendienteCierre(id: string): Promise<void>;

  /** Deja anotado a qué empleado pertenece el documento, si aún no lo tenía. */
  vincularEmpleado(id: string, employeeId: string): Promise<void>;

  /** Los del empleador en ese mes y esas sedes, por documento del trabajador. */
  listarDelPeriodo(nitNorm: string, periodo: string, sedeIds: readonly string[]): Promise<DocumentoNominaData[]>;

  /** El último aceptado, vigente y no superado de la cadena de esa raíz. */
  cabezaDeCadena(raizId: string): Promise<DocumentoNominaData | null>;

  /** Los 102 vigentes del mes de esos trabajadores (por documento) en esas sedes. */
  vigentes102(f: { nitNorm: string; periodo: string; sedeIds: readonly string[]; docNumbers: readonly string[] }): Promise<
    DocumentoNominaData[]
  >;

  /** Los aceptados (102 y 103) del trabajador, el mes y el empleador. */
  aceptadosDeEmpleado(employeeId: string, nitNorm: string, periodo: string): Promise<DocumentoNominaAceptado[]>;

  /** ¿El trabajador tiene un documento aceptado y no superado de ese mes (de cualquier empleador)? */
  hayAceptadoVigente(employeeId: string, periodo: string): Promise<boolean>;
}
