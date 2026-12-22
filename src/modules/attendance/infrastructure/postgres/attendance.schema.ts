import { bigint, index, text, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  app,
  businessId,
  dinero,
  idPk,
  marcasDeTiempo,
  noVacio,
  politicaEmpresa,
  ref,
} from '../../../../shared/db/base';
import type { EditRequestStatus } from '../../domain/attendance.constants';

/**
 * Tablas de empresa de asistencia (`biz_<id>` en Mongo). Las propiedades TS llevan
 * el nombre exacto del campo Mongo. `seq` (identity) desempata los listados y
 * decide cuál es «la última» marca al agrupar (el `$last` de Mongo).
 */

/** `attendance_records`: una marca por sede, empleado y día. */
export const attendanceRecords = app
  .table(
    'attendance_records',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      sedeId: ref('sede_id').notNull(),
      employeeId: text('employee_id').notNull(),
      employeeName: text('employee_name').notNull(),
      workDate: text('work_date').notNull(),
      checkIn: text('check_in'),
      checkOut: text('check_out'),
      hours: dinero('hours').notNull().default(0),
      note: text('note'),
      registeredByEmail: text('registered_by_email'),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('attendance_records_business_sede_emp_date_uq').on(
        t.businessId,
        t.sedeId,
        t.employeeId,
        t.workDate,
      ),
      index('attendance_records_business_emp_date_idx').on(t.businessId, t.employeeId, t.workDate),
      index('attendance_records_business_sede_date_idx').on(t.businessId, t.sedeId, t.workDate),
      noVacio('attendance_records', t.employeeId),
      noVacio('attendance_records', t.employeeName),
      noVacio('attendance_records', t.workDate),
      politicaEmpresa('attendance_records'),
    ],
  )
  .enableRLS();

/** `attendance_edit_requests`: solicitudes de corrección de horas. */
export const attendanceEditRequests = app
  .table(
    'attendance_edit_requests',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      sedeId: ref('sede_id').notNull(),
      employeeId: text('employee_id').notNull(),
      employeeName: text('employee_name').notNull(),
      workDate: text('work_date').notNull(),
      currentCheckIn: text('current_check_in'),
      currentCheckOut: text('current_check_out'),
      proposedCheckIn: text('proposed_check_in'),
      proposedCheckOut: text('proposed_check_out'),
      reason: text('reason').notNull(),
      status: text('status').$type<EditRequestStatus>().notNull().default('pending'),
      requestedByEmail: text('requested_by_email'),
      resolvedByEmail: text('resolved_by_email'),
      resolutionNote: text('resolution_note'),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('attendance_edit_requests_business_sede_emp_date_idx').on(
        t.businessId,
        t.sedeId,
        t.employeeId,
        t.workDate,
      ),
      index('attendance_edit_requests_business_status_created_idx').on(t.businessId, t.status, t.createdAt),
      noVacio('attendance_edit_requests', t.employeeId),
      noVacio('attendance_edit_requests', t.employeeName),
      noVacio('attendance_edit_requests', t.workDate),
      noVacio('attendance_edit_requests', t.reason),
      politicaEmpresa('attendance_edit_requests'),
    ],
  )
  .enableRLS();
