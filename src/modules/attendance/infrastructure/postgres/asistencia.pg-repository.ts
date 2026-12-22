import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, gte, inArray, lte, sql } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, binario, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  AsistenciaData,
  ClaveAsistencia,
  FiltroResumenAsistencia,
  ResumenAsistencia,
  TurnoAsistencia,
  ValoresAsistencia,
} from '../../domain/asistencia';
import type { AsistenciaRepository } from '../../domain/repositories/asistencia.repository';
import { attendanceRecords as A } from './attendance.schema';

const plano = (fila: typeof A.$inferSelect) => aPlanoPg<AsistenciaData>(fila);

/** Asistencia sobre Postgres (`app.attendance_records`): una marca por (empresa, sede, empleado, día). */
@Injectable()
export class AsistenciaPgRepository implements AsistenciaRepository {
  constructor(private readonly pg: PostgresService) {}

  async listarDelDia(sedeId: string, workDate: string): Promise<AsistenciaData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(A)
        .where(and(eq(A.businessId, empresa), eq(A.sedeId, sedeId), eq(A.workDate, workDate)))
        .orderBy(asc(binario(A.employeeName)), asc(A.seq)),
    );
    return filas.map(plano);
  }

  async buscar(clave: ClaveAsistencia): Promise<AsistenciaData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(A)
        .where(
          and(
            eq(A.businessId, empresa),
            eq(A.sedeId, clave.sedeId),
            eq(A.employeeId, clave.employeeId),
            eq(A.workDate, clave.workDate),
          ),
        ),
    );
    return fila ? plano(fila) : null;
  }

  async fijar(clave: ClaveAsistencia, valores: ValoresAsistencia): Promise<AsistenciaData> {
    const empresa = empresaParaConsulta();
    // Como el `$set` de Mongoose, las claves `undefined` no se tocan (las quita del update).
    const escribir = limpiar(valores) as Partial<typeof A.$inferInsert>;
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(A)
        .values({ ...escribir, id: nuevoId(), businessId: empresa, ...clave } as typeof A.$inferInsert)
        .onConflictDoUpdate({
          target: [A.businessId, A.sedeId, A.employeeId, A.workDate],
          set: { ...escribir, updatedAt: new Date() },
        })
        .returning(),
    );
    return plano(fila!);
  }

  async resumir(filtro: FiltroResumenAsistencia): Promise<ResumenAsistencia[]> {
    const empresa = empresaParaConsulta();
    if (!filtro.sedeId && filtro.sedeIds && filtro.sedeIds.length === 0) return [];
    const nombre = sql<string>`(array_agg(${A.employeeName} order by ${A.seq} desc))[1]`;
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({
          employeeId: A.employeeId,
          sedeId: A.sedeId,
          employeeName: nombre,
          hours: sql<string>`sum(${A.hours})`,
          days: sql<string>`count(*)`,
        })
        .from(A)
        .where(
          and(
            eq(A.businessId, empresa),
            gte(A.workDate, filtro.desde),
            lte(A.workDate, filtro.hasta),
            gt(A.hours, 0),
            filtro.sedeId
              ? eq(A.sedeId, filtro.sedeId)
              : filtro.sedeIds
                ? inArray(A.sedeId, [...filtro.sedeIds])
                : undefined,
          ),
        )
        .groupBy(A.employeeId, A.sedeId)
        .orderBy(asc(sql`${nombre} collate "C"`), asc(A.employeeId), asc(A.sedeId)),
    );
    return filas.map((f) => ({
      employeeId: f.employeeId,
      sedeId: f.sedeId,
      employeeName: f.employeeName,
      hours: Number(f.hours),
      days: Number(f.days),
    }));
  }

  async listarTurnos(employeeIds: readonly string[], desde: string, hasta: string): Promise<TurnoAsistencia[]> {
    if (employeeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ employeeId: A.employeeId, workDate: A.workDate, checkIn: A.checkIn, checkOut: A.checkOut })
        .from(A)
        .where(
          and(
            eq(A.businessId, empresa),
            inArray(A.employeeId, [...employeeIds]),
            gte(A.workDate, desde),
            lte(A.workDate, hasta),
          ),
        )
        .orderBy(asc(A.workDate), asc(A.seq)),
    );
    return filas.map((f) => ({
      employeeId: f.employeeId,
      workDate: f.workDate,
      checkIn: f.checkIn ?? undefined,
      checkOut: f.checkOut ?? undefined,
    }));
  }
}
