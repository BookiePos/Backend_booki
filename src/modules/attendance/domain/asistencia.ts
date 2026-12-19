import type { EditRequestStatus } from './attendance.constants';

/**
 * Tipos planos de la asistencia (sin Mongoose ni ObjectId). Los repositorios
 * entregan y reciben esto; qué base los guarda es asunto de la infraestructura.
 */

/** Marca de un empleado en una sede y día. */
export interface AsistenciaData {
  id: string;
  /** Alias legado de `id` que lee el contrato HTTP. */
  _id: string;
  sedeId: string;
  employeeId: string;
  employeeName: string;
  workDate: string;
  checkIn?: string;
  checkOut?: string;
  hours: number;
  note?: string;
  registeredByEmail?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Identifica la marca: una por sede, empleado y día. */
export interface ClaveAsistencia {
  sedeId: string;
  employeeId: string;
  workDate: string;
}

/**
 * Lo que se escribe en la marca (upsert). Las claves con `undefined` se
 * escriben tal cual llegan, como antes del repositorio.
 */
export interface ValoresAsistencia {
  checkIn?: string;
  checkOut?: string;
  hours: number;
  employeeName: string;
  note?: string;
  registeredByEmail?: string;
}

/** Horas por empleado y sede en un rango (lo que agrega "Turnos"). */
export interface ResumenAsistencia {
  employeeId: string;
  sedeId: string;
  employeeName: string;
  hours: number;
  days: number;
}

export interface FiltroResumenAsistencia {
  desde: string;
  hasta: string;
  /** Una sede concreta (ya validado su acceso)… */
  sedeId?: string;
  /** …o el alcance del usuario (`null` = todas). Se ignora si hay `sedeId`. */
  sedeIds?: readonly string[] | null;
}

/** Lo mínimo de una marca para clasificar horas en nómina. */
export interface TurnoAsistencia {
  employeeId: string;
  workDate: string;
  checkIn?: string;
  checkOut?: string;
}

/** Solicitud de un trabajador para corregir horas ya registradas. */
export interface SolicitudEdicionData {
  id: string;
  _id: string;
  sedeId: string;
  employeeId: string;
  employeeName: string;
  workDate: string;
  currentCheckIn?: string;
  currentCheckOut?: string;
  proposedCheckIn?: string;
  proposedCheckOut?: string;
  reason: string;
  status: EditRequestStatus;
  requestedByEmail?: string;
  resolvedByEmail?: string;
  resolutionNote?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export type NuevaSolicitudEdicion = Omit<
  SolicitudEdicionData,
  'id' | '_id' | 'createdAt' | 'updatedAt' | 'resolvedByEmail' | 'resolutionNote'
>;

export interface ResolucionSolicitud {
  status: EditRequestStatus;
  resolvedByEmail?: string;
  resolutionNote?: string;
}

export interface FiltroSolicitudesEdicion {
  /** Una sede concreta (ya validado su acceso)… */
  sedeId?: string;
  /** …o el alcance del usuario (`null` = todas). Se ignora si hay `sedeId`. */
  sedeIds?: readonly string[] | null;
  status?: EditRequestStatus;
}
