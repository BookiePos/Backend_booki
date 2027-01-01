import { employees, positions } from '../../../modules/employees/infrastructure/postgres/employees.schema';
import {
  attendanceEditRequests,
  attendanceRecords,
} from '../../../modules/attendance/infrastructure/postgres/attendance.schema';
import { directo } from '../definir';
import type { Copiador, Documento } from '../tipos';

/**
 * Como el `crear` de `EmpleadoPgRepository`: en un insert `null` = sin valor, así que
 * se omite y rige el default de la columna (`docType` 'CC', `contractType`
 * 'indefinido', `status` 'activo', `documents` []); cada documento del checklist
 * lleva `status` 'pendiente' por defecto y sin claves nulas (`documentoLegal`).
 */
function prepararEmpleado(doc: Documento): Documento {
  const d = Object.fromEntries(Object.entries(doc).filter(([, v]) => v !== null)) as Documento;
  if (Array.isArray(d.documents)) {
    d.documents = (d.documents as Documento[]).map((x) => {
      const limpio = Object.fromEntries(Object.entries(x ?? {}).filter(([, v]) => v !== null && v !== undefined));
      return { ...limpio, status: limpio.status ?? 'pendiente' };
    });
  }
  return d;
}

/** Empleados (cargos y fichas) y asistencia (turnos y solicitudes de edición). */
export const copiadoresEmpleados: Copiador[] = [
  directo({ nombre: 'positions', alcance: 'empresa', coleccion: 'positions', tabla: positions }),
  directo({
    nombre: 'employees',
    alcance: 'empresa',
    coleccion: 'employees',
    tabla: employees,
    sumas: ['salary'],
    preparar: prepararEmpleado,
  }),
];

export const copiadoresAsistencia: Copiador[] = [
  directo({ nombre: 'attendance_records', alcance: 'empresa', coleccion: 'attendance_records', tabla: attendanceRecords, sumas: ['hours'] }),
  directo({ nombre: 'attendance_edit_requests', alcance: 'empresa', coleccion: 'attendance_edit_requests', tabla: attendanceEditRequests }),
];
