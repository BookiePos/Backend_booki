import type {
  FiltroSolicitudesEdicion,
  NuevaSolicitudEdicion,
  ResolucionSolicitud,
  SolicitudEdicionData,
} from '../asistencia';

export const SOLICITUD_EDICION_REPOSITORY = Symbol('SolicitudEdicionRepository');

/** Solicitudes de edición de horas (trabajador → aprobación en Operación). */
export interface SolicitudEdicionRepository {
  /** La solicitud pendiente de ese empleado, sede y día, si la hay. */
  buscarPendiente(sedeId: string, employeeId: string, workDate: string): Promise<SolicitudEdicionData | null>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<SolicitudEdicionData | null>;

  crear(nueva: NuevaSolicitudEdicion): Promise<SolicitudEdicionData>;

  /** La más reciente primero. */
  listar(filtro: FiltroSolicitudesEdicion): Promise<SolicitudEdicionData[]>;

  /** Marca la solicitud como resuelta. `null` si no existe. */
  resolver(id: string, resolucion: ResolucionSolicitud): Promise<SolicitudEdicionData | null>;
}
