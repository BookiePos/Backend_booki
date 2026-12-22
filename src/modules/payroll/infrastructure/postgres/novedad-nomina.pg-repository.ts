import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { FiltroNovedades, NovedadData, NuevaNovedad } from '../../domain/nomina';
import type { NovedadNominaRepository } from '../../domain/repositories/novedad-nomina.repository';
import { payrollNovedades as N } from './payroll.schema';

const plano = (fila: typeof N.$inferSelect) => aPlanoPg<NovedadData>(fila);

/** Novedades sobre Postgres (`app.payroll_novedades`). */
@Injectable()
export class NovedadNominaPgRepository implements NovedadNominaRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(nueva: NuevaNovedad): Promise<NovedadData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(N)
        .values({ ...limpiar(nueva), id: nuevoId(), businessId: empresa } as typeof N.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async buscarPorId(id: string): Promise<NovedadData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(N).where(and(eq(N.businessId, empresa), eq(N.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  /** La de inicio más reciente primero, hasta 200; a igual fecha, la última en entrar. */
  async listar(filtro: FiltroNovedades): Promise<NovedadData[]> {
    if (filtro.employeeIds && filtro.employeeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(N)
        .where(
          and(
            eq(N.businessId, empresa),
            filtro.employeeIds ? inArray(N.employeeId, [...filtro.employeeIds]) : undefined,
            filtro.fechaInicioHasta ? lte(N.fechaInicio, filtro.fechaInicioHasta) : undefined,
            filtro.fechaFinDesde ? gte(N.fechaFin, filtro.fechaFinDesde) : undefined,
          ),
        )
        .orderBy(desc(sql`${N.fechaInicio} collate "C"`), desc(N.seq))
        .limit(200),
    );
    return filas.map(plano);
  }

  async listarActivasQueTocan(employeeIds: readonly string[], desde: string, hasta: string): Promise<NovedadData[]> {
    if (employeeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(N)
        .where(
          and(
            eq(N.businessId, empresa),
            inArray(N.employeeId, [...employeeIds]),
            eq(N.estado, 'activa'),
            lte(N.fechaInicio, hasta),
            gte(N.fechaFin, desde),
          ),
        )
        .orderBy(asc(N.seq)),
    );
    return filas.map(plano);
  }

  async listarVacaciones(employeeId: string, desde: string, hasta: string): Promise<NovedadData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(N)
        .where(
          and(
            eq(N.businessId, empresa),
            eq(N.employeeId, employeeId),
            eq(N.estado, 'activa'),
            eq(N.tipo, 'vacaciones'),
            gte(N.fechaInicio, desde),
            lte(N.fechaInicio, hasta),
          ),
        )
        .orderBy(asc(N.seq)),
    );
    return filas.map(plano);
  }

  async buscarCruce(employeeId: string, desde: string, hasta: string): Promise<NovedadData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(N)
        .where(
          and(
            eq(N.businessId, empresa),
            eq(N.employeeId, employeeId),
            eq(N.estado, 'activa'),
            lte(N.fechaInicio, hasta),
            gte(N.fechaFin, desde),
          ),
        )
        .orderBy(asc(N.seq))
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  async listarCruzadasSalvo(id: string, employeeId: string, desde: string, hasta: string): Promise<NovedadData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(N)
        .where(
          and(
            eq(N.businessId, empresa),
            eq(N.employeeId, employeeId),
            eq(N.estado, 'activa'),
            ne(N.id, id),
            lte(N.fechaInicio, hasta),
            gte(N.fechaFin, desde),
          ),
        )
        .orderBy(asc(N.seq)),
    );
    return filas.map(plano);
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(N).where(and(eq(N.businessId, empresa), eq(N.id, id))));
  }

  /** Candado: `update … where estado = 'activa' returning`; de dos llamadas a la vez, una sola gana. */
  async anular(id: string, anuladaPor: string | undefined): Promise<NovedadData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .update(N)
        .set({ estado: 'anulada', anuladaEn: new Date(), ...(anuladaPor === undefined ? {} : { anuladaPor: anuladaPor.trim() }) })
        .where(and(eq(N.businessId, empresa), eq(N.id, id), eq(N.estado, 'activa')))
        .returning(),
    );
    return fila ? plano(fila) : null;
  }
}
