import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AsistenciaData,
  SolicitudEdicionData,
} from '../domain/asistencia';
import type { EditRequestStatus } from '../domain/attendance.constants';
import {
  ASISTENCIA_REPOSITORY,
  type AsistenciaRepository,
} from '../domain/repositories/asistencia.repository';
import {
  SOLICITUD_EDICION_REPOSITORY,
  type SolicitudEdicionRepository,
} from '../domain/repositories/solicitud-edicion.repository';
import {
  EMPLEADO_REPOSITORY,
  type EmpleadoRepository,
} from '../../employees/domain/repositories/empleado.repository';
import { SedesService } from '../../sedes/application/sedes.service';
import { UpsertAttendanceDto } from './dto/upsert-attendance.dto';
import { AdminSetAttendanceDto } from './dto/admin-set-attendance.dto';
import {
  CreateEditRequestDto,
  ResolveEditRequestDto,
} from './dto/edit-request.dto';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import {
  assertSedeAccess,
  allowedSedeIds,
} from '../../core-auth/domain/sede-access';
import { redondearA } from '../../finance/domain/money.util';

/** Empleado del expediente asignado a la sede (para el control de horas). */
export interface WorkerView {
  id: string;
  name: string;
  position: string;
}

/** Horas trabajadas acumuladas de un empleado en una sede (para "Turnos"). */
export interface AttendanceSummaryRow {
  userId: string;
  userName: string;
  sedeId: string;
  sedeName: string;
  hours: number;
  days: number;
}

/** Minutos desde medianoche de un "HH:MM". */
function toMinutes(hhmm: string): number {
  const parts = hhmm.split(':');
  return Number(parts[0] ?? 0) * 60 + Number(parts[1] ?? 0);
}

/** Horas entre dos "HH:MM" (cruza medianoche si salida < entrada). */
function computeHours(checkIn?: string, checkOut?: string): number {
  if (!checkIn || !checkOut) return 0;
  let mins = toMinutes(checkOut) - toMinutes(checkIn);
  if (mins < 0) mins += 24 * 60;
  return redondearA(mins / 60, 2);
}

@Injectable()
export class AttendanceService {
  constructor(
    @Inject(ASISTENCIA_REPOSITORY)
    private readonly asistencia: AsistenciaRepository,
    @Inject(SOLICITUD_EDICION_REPOSITORY)
    private readonly solicitudes: SolicitudEdicionRepository,
    @Inject(EMPLEADO_REPOSITORY)
    private readonly employees: EmpleadoRepository,
    private readonly sedes: SedesService,
  ) {}

  /** Nombre del empleado (expediente) o el snapshot previo si no se encuentra. */
  private async employeeName(
    employeeId: string,
    fallback = 'Empleado',
  ): Promise<string> {
    const e = await this.employees.buscarPorId(employeeId);
    return e ? `${e.firstName} ${e.lastName}`.trim() : fallback;
  }

  /** Empleados (activos) asignados a la sede — del expediente de RRHH. */
  async workers(sedeId: string, user: JwtUser): Promise<WorkerView[]> {
    assertSedeAccess(user, sedeId);
    const docs = await this.employees.listarActivosDeSede(sedeId);
    return docs.map((e) => ({
      id: e.id,
      name: `${e.firstName} ${e.lastName}`.trim(),
      position: e.positionName ?? '',
    }));
  }

  /** Registros de asistencia de una sede en un día. */
  list(sedeId: string, workDate: string, user: JwtUser): Promise<AsistenciaData[]> {
    assertSedeAccess(user, sedeId);
    return this.asistencia.listarDelDia(sedeId, workDate);
  }

  /**
   * Horas trabajadas por empleado y sede en un rango de fechas. Base de
   * "Turnos" / nómina. Alcance: si llega `sedeIdParam` se limita a esa sede
   * (con control de acceso); si no, agrega sobre las sedes que el usuario puede
   * ver (todas, para el dueño).
   */
  async summary(
    from: string,
    to: string,
    sedeIdParam: string | undefined,
    user: JwtUser,
  ): Promise<AttendanceSummaryRow[]> {
    let sedeIds: string[] | null | undefined;
    if (sedeIdParam) {
      assertSedeAccess(user, sedeIdParam);
    } else {
      sedeIds = allowedSedeIds(user); // null = ve todas
    }
    const rows = await this.asistencia.resumir({
      desde: from,
      hasta: to,
      sedeId: sedeIdParam || undefined,
      sedeIds,
    });

    const idsDeSedes = [...new Set(rows.map((r) => r.sedeId))];
    const sedeDocs = idsDeSedes.length > 0 ? await this.sedes.list(idsDeSedes) : [];
    const nameById = new Map(sedeDocs.map((s) => [s.id, s.name]));

    return rows.map((r) => ({
      userId: r.employeeId,
      userName: r.employeeName,
      sedeId: r.sedeId,
      sedeName: nameById.get(r.sedeId) ?? 'Sede',
      hours: redondearA(r.hours, 2),
      days: r.days,
    }));
  }

  /**
   * Registra las horas de un empleado en un día. Write-once: una hora de
   * entrada o de salida ya registrada NO se puede modificar (solo se puede
   * completar la que aún falte). Así el control de horas es inmutable.
   */
  async upsert(
    dto: UpsertAttendanceDto,
    user: JwtUser,
  ): Promise<AsistenciaData> {
    assertSedeAccess(user, dto.sedeId);
    const clave = {
      sedeId: dto.sedeId,
      employeeId: dto.employeeId,
      workDate: dto.workDate,
    };
    const existing = await this.asistencia.buscar(clave);

    // La hora ya registrada es inmutable: reintentar con el mismo valor es un
    // no-op, pero intentar cambiarla se rechaza.
    if (existing?.checkIn && dto.checkIn && dto.checkIn !== existing.checkIn) {
      throw new BadRequestException(
        'La hora de entrada ya fue registrada y no puede modificarse.',
      );
    }
    if (existing?.checkOut && dto.checkOut && dto.checkOut !== existing.checkOut) {
      throw new BadRequestException(
        'La hora de salida ya fue registrada y no puede modificarse.',
      );
    }

    // Lo ya guardado manda; solo se rellena lo que falte.
    const checkIn = existing?.checkIn ?? dto.checkIn;
    const checkOut = existing?.checkOut ?? dto.checkOut;
    const employee = await this.employees.buscarPorId(dto.employeeId);
    const employeeName = employee
      ? `${employee.firstName} ${employee.lastName}`.trim()
      : (existing?.employeeName ?? 'Empleado');
    return this.asistencia.fijar(clave, {
      checkIn,
      checkOut,
      hours: computeHours(checkIn, checkOut),
      employeeName,
      note: dto.note ?? existing?.note,
      registeredByEmail: user.email,
    });
  }

  /**
   * Fija las horas de un empleado en un día desde Operación (sin la regla
   * write-once del POS): un administrador puede corregir o limpiar lo ya
   * registrado. Enviar cadena vacía en checkIn/checkOut limpia esa hora.
   */
  async adminSet(
    dto: AdminSetAttendanceDto,
    user: JwtUser,
  ): Promise<AsistenciaData> {
    assertSedeAccess(user, dto.sedeId);
    const clave = {
      sedeId: dto.sedeId,
      employeeId: dto.employeeId,
      workDate: dto.workDate,
    };
    const existing = await this.asistencia.buscar(clave);

    // undefined = no tocar; "" = limpiar; "HH:MM" = fijar.
    const checkIn =
      dto.checkIn === undefined ? existing?.checkIn : dto.checkIn || undefined;
    const checkOut =
      dto.checkOut === undefined ? existing?.checkOut : dto.checkOut || undefined;
    const employeeName = await this.employeeName(
      dto.employeeId,
      existing?.employeeName ?? 'Empleado',
    );
    return this.asistencia.fijar(clave, {
      checkIn,
      checkOut,
      hours: computeHours(checkIn, checkOut),
      employeeName,
      note: dto.note ?? existing?.note,
      registeredByEmail: user.email,
    });
  }

  // ── Solicitudes de edición (trabajador → aprobación en Operación) ────────────

  /**
   * Un trabajador solicita corregir sus horas ya registradas de un día. Queda
   * pendiente hasta que en Operación la aprueban o rechazan. Solo se permite una
   * solicitud pendiente por empleado+sede+día a la vez.
   */
  async requestEdit(
    dto: CreateEditRequestDto,
    user: JwtUser,
  ): Promise<SolicitudEdicionData> {
    assertSedeAccess(user, dto.sedeId);
    if (!dto.proposedCheckIn && !dto.proposedCheckOut) {
      throw new BadRequestException(
        'Indica la hora de entrada o de salida que quieres corregir.',
      );
    }
    const record = await this.asistencia.buscar({
      sedeId: dto.sedeId,
      employeeId: dto.employeeId,
      workDate: dto.workDate,
    });

    const dup = await this.solicitudes.buscarPendiente(
      dto.sedeId,
      dto.employeeId,
      dto.workDate,
    );
    if (dup) {
      throw new BadRequestException(
        'Ya hay una solicitud pendiente para ese día; espera a que la revisen.',
      );
    }

    const employeeName = await this.employeeName(
      dto.employeeId,
      record?.employeeName,
    );
    return this.solicitudes.crear({
      sedeId: dto.sedeId,
      employeeId: dto.employeeId,
      employeeName,
      workDate: dto.workDate,
      currentCheckIn: record?.checkIn,
      currentCheckOut: record?.checkOut,
      proposedCheckIn: dto.proposedCheckIn || undefined,
      proposedCheckOut: dto.proposedCheckOut || undefined,
      reason: dto.reason.trim(),
      status: 'pending',
      requestedByEmail: user.email,
    });
  }

  /** Solicitudes de edición del alcance del usuario (Operación). */
  async listRequests(
    query: { status?: EditRequestStatus; sedeId?: string },
    user: JwtUser,
  ): Promise<SolicitudEdicionData[]> {
    if (query.sedeId) assertSedeAccess(user, query.sedeId);
    return this.solicitudes.listar({
      sedeId: query.sedeId || undefined,
      sedeIds: query.sedeId ? undefined : allowedSedeIds(user),
      status: query.status,
    });
  }

  /**
   * Aprueba (aplica las horas propuestas al registro, sin la regla write-once)
   * o rechaza una solicitud de edición.
   */
  async resolveRequest(
    id: string,
    dto: ResolveEditRequestDto,
    user: JwtUser,
  ): Promise<SolicitudEdicionData> {
    const req = await this.solicitudes.buscarPorId(id);
    if (!req) throw new NotFoundException('Solicitud no encontrada');
    assertSedeAccess(user, req.sedeId);
    if (req.status !== 'pending') {
      throw new BadRequestException('La solicitud ya fue resuelta.');
    }

    if (dto.approve) {
      const clave = {
        sedeId: req.sedeId,
        employeeId: req.employeeId,
        workDate: req.workDate,
      };
      const existing = await this.asistencia.buscar(clave);
      // Solo se reemplazan las horas que la solicitud propone; la otra se
      // conserva tal cual estaba.
      const checkIn = req.proposedCheckIn ?? existing?.checkIn;
      const checkOut = req.proposedCheckOut ?? existing?.checkOut;
      await this.asistencia.fijar(clave, {
        checkIn,
        checkOut,
        hours: computeHours(checkIn, checkOut),
        employeeName: req.employeeName,
        registeredByEmail: user.email,
      });
    }

    const resuelta = await this.solicitudes.resolver(id, {
      status: dto.approve ? 'approved' : 'rejected',
      resolvedByEmail: user.email,
      resolutionNote: dto.note?.trim(),
    });
    if (!resuelta) throw new NotFoundException('Solicitud no encontrada');
    return resuelta;
  }
}
