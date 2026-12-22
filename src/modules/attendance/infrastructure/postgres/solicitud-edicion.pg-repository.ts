import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  FiltroSolicitudesEdicion,
  NuevaSolicitudEdicion,
  ResolucionSolicitud,
  SolicitudEdicionData,
} from '../../domain/asistencia';
import type { SolicitudEdicionRepository } from '../../domain/repositories/solicitud-edicion.repository';
import { attendanceEditRequests as S } from './attendance.schema';

const plano = (fila: typeof S.$inferSelect) => aPlanoPg<SolicitudEdicionData>(fila);

/** Solicitudes de edición de horas sobre Postgres (`app.attendance_edit_requests`). */
@Injectable()
export class SolicitudEdicionPgRepository implements SolicitudEdicionRepository {
  constructor(private readonly pg: PostgresService) {}

  async buscarPendiente(sedeId: string, employeeId: string, workDate: string): Promise<SolicitudEdicionData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(S)
        .where(
          and(
            eq(S.businessId, empresa),
            eq(S.sedeId, sedeId),
            eq(S.employeeId, employeeId),
            eq(S.workDate, workDate),
            eq(S.status, 'pending'),
          ),
        )
        .orderBy(asc(S.seq))
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  async buscarPorId(id: string): Promise<SolicitudEdicionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(S).where(and(eq(S.businessId, empresa), eq(S.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async crear(nueva: NuevaSolicitudEdicion): Promise<SolicitudEdicionData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(S)
        .values({ ...limpiar(nueva), id: nuevoId(), businessId: empresa } as typeof S.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  /** La más reciente primero; a igual `createdAt`, la última en entrar. */
  async listar(filtro: FiltroSolicitudesEdicion): Promise<SolicitudEdicionData[]> {
    if (!filtro.sedeId && filtro.sedeIds && filtro.sedeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(S)
        .where(
          and(
            eq(S.businessId, empresa),
            filtro.sedeId
              ? eq(S.sedeId, filtro.sedeId)
              : filtro.sedeIds
                ? inArray(S.sedeId, [...filtro.sedeIds])
                : undefined,
            filtro.status ? eq(S.status, filtro.status) : undefined,
          ),
        )
        .orderBy(desc(S.createdAt), desc(S.seq)),
    );
    return filas.map(plano);
  }

  async resolver(id: string, resolucion: ResolucionSolicitud): Promise<SolicitudEdicionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const quien = resolucion.resolvedByEmail?.trim();
    const nota = resolucion.resolutionNote?.trim();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .update(S)
        .set({ status: resolucion.status, resolvedByEmail: quien ?? null, resolutionNote: nota ?? null })
        .where(and(eq(S.businessId, empresa), eq(S.id, id)))
        .returning(),
    );
    return fila ? plano(fila) : null;
  }
}
