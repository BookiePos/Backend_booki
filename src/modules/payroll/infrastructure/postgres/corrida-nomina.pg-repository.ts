import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  ColillaData,
  ColillasDeEmpleado,
  CorridaData,
  CorridaResumenData,
  FiltroColillasDeEmpleado,
  NuevaCorrida,
  PagoCorrida,
  TotalesCorrida,
} from '../../domain/nomina';
import type { CorridaNominaRepository } from '../../domain/repositories/corrida-nomina.repository';
import { proyectar } from './comun';
import { payrollRunSlips as S, payrollRuns as R } from './payroll.schema';

type Fila = typeof R.$inferSelect;

/** Fila de colilla → colilla del dominio (sin llaves ni campos vacíos; `breakdown` y los detalles ya vienen enteros del jsonb). */
function aColilla(f: typeof S.$inferSelect): ColillaData {
  const { runId: _r, id: _i, ...resto } = f;
  const plano = aPlanoPg<Record<string, unknown>>(resto);
  delete plano._id;
  return plano as unknown as ColillaData;
}

const totalesDe = (f: Fila): TotalesCorrida => ({
  devengado: f.totalsDevengado,
  deducciones: f.totalsDeducciones,
  neto: f.totalsNeto,
  aportes: f.totalsAportes,
  provisiones: f.totalsProvisiones,
  costo: f.totalsCosto,
});

const columnasDeTotales = (t: TotalesCorrida) => ({
  totalsDevengado: t.devengado,
  totalsDeducciones: t.deducciones,
  totalsNeto: t.neto,
  totalsAportes: t.aportes,
  totalsProvisiones: t.provisiones,
  totalsCosto: t.costo,
});

const columnasDePago = (p: PagoCorrida) => ({
  pagoMedio: p.medio,
  pagoFecha: p.fecha,
  pagoDeclaradoPor: p.declaradoPor ?? null,
  pagoDeclaradoEn: p.declaradoEn ?? null,
});

const SIN_PAGO = { pagoMedio: null, pagoFecha: null, pagoDeclaradoPor: null, pagoDeclaradoEn: null };

/** Fila de corrida → corrida del dominio sin colillas. `sedeId` nulo se conserva (consolidada); `pago` solo si se declaró. */
function aResumen(f: Fila): CorridaResumenData {
  const { pagoMedio, pagoFecha, pagoDeclaradoPor, pagoDeclaradoEn } = f;
  const base = aPlanoPg<Record<string, unknown>>(
    {
      ...Object.fromEntries(
        Object.entries(f).filter(([k]) => !/^(pago[A-Z]|totals[A-Z])/.test(k)),
      ),
    },
    ['sedeId'],
  );
  base.totals = totalesDe(f);
  if (pagoMedio != null) {
    const pago: PagoCorrida = { medio: pagoMedio, fecha: pagoFecha ?? '' };
    if (pagoDeclaradoPor != null) pago.declaradoPor = pagoDeclaradoPor;
    if (pagoDeclaradoEn != null) pago.declaradoEn = pagoDeclaradoEn;
    base.pago = pago;
  }
  return base as unknown as CorridaResumenData;
}

/**
 * Corridas de nómina sobre Postgres (`app.payroll_runs` + hija `payroll_run_slips`).
 * `sedeId` es nulo en las consolidadas (`coverage: 'all'`): dos índices únicos
 * parciales reproducen el único de Mongo (period, coverage, sedeId) con null como valor.
 */
@Injectable()
export class CorridaNominaPgRepository implements CorridaNominaRepository {
  constructor(private readonly pg: PostgresService) {}

  /** Corridas con sus colillas (en el orden en que se calcularon). Misma `tx`. */
  private async armar(tx: TxPg, empresa: string, filas: Fila[]): Promise<CorridaData[]> {
    if (filas.length === 0) return [];
    const colillas = await tx
      .select()
      .from(S)
      .where(and(eq(S.businessId, empresa), inArray(S.runId, filas.map((f) => f.id))))
      .orderBy(asc(S.seq));
    const porCorrida = new Map<string, ColillaData[]>();
    for (const c of colillas) {
      const lista = porCorrida.get(c.runId) ?? [];
      lista.push(aColilla(c));
      porCorrida.set(c.runId, lista);
    }
    return filas.map((f) => ({ ...aResumen(f), slips: porCorrida.get(f.id) ?? [] }) as CorridaData);
  }

  /** Subconsulta: corridas que tienen una colilla de alguno de esos empleados. */
  private conEmpleados(tx: TxPg, empresa: string, employeeIds: readonly string[]) {
    return tx
      .select({ id: S.runId })
      .from(S)
      .where(and(eq(S.businessId, empresa), inArray(S.employeeId, [...employeeIds])));
  }

  async buscarPorId(id: string): Promise<CorridaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx.select().from(R).where(and(eq(R.businessId, empresa), eq(R.id, id)));
      return (await this.armar(tx, empresa, filas))[0] ?? null;
    });
  }

  async buscarPorPeriodoCobertura(period: string, coverage: string, sedeId: string | null): Promise<CorridaData | null> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(R)
        .where(
          and(
            eq(R.businessId, empresa),
            eq(R.period, period),
            eq(R.coverage, coverage),
            sedeId ? eq(R.sedeId, sedeId) : isNull(R.sedeId),
          ),
        )
        .orderBy(asc(R.seq))
        .limit(1);
      return (await this.armar(tx, empresa, filas))[0] ?? null;
    });
  }

  /** Solo `period`, `coverage` y `sedeId` (lo que pedía el `select` de Mongo). */
  async listarBorradores(periodos: readonly string[]): Promise<CorridaResumenData[]> {
    if (periodos.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(R)
        .where(and(eq(R.businessId, empresa), inArray(R.period, [...periodos]), eq(R.status, 'borrador')))
        .orderBy(asc(R.seq)),
    );
    return filas.map((f) => proyectar<CorridaResumenData>(aResumen(f) as unknown as Record<string, unknown>, ['period', 'coverage', 'sedeId']));
  }

  /** Solo `period`. */
  async ultimaCerrada(): Promise<CorridaResumenData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(R)
        .where(and(eq(R.businessId, empresa), eq(R.status, 'cerrada')))
        .orderBy(desc(sql`${R.period} collate "C"`), desc(R.createdAt), desc(R.seq))
        .limit(1),
    );
    return fila ? proyectar<CorridaResumenData>(aResumen(fila) as unknown as Record<string, unknown>, ['period']) : null;
  }

  /** Las 60 más recientes, sin colillas. */
  async listarResumen(sedeIds: readonly string[] | null): Promise<CorridaResumenData[]> {
    if (sedeIds && sedeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(R)
        .where(
          and(eq(R.businessId, empresa), sedeIds ? and(eq(R.coverage, 'sede'), inArray(R.sedeId, [...sedeIds])) : undefined),
        )
        .orderBy(desc(R.createdAt), desc(R.seq))
        .limit(60),
    );
    return filas.map(aResumen);
  }

  /** Solo periodo, sede, cobertura, estado, creación y `totals.costo`. */
  async listarParaResultados(): Promise<CorridaResumenData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx.select().from(R).where(eq(R.businessId, empresa)).orderBy(asc(R.seq)),
    );
    return filas.map((f) => ({
      ...proyectar<CorridaResumenData>(aResumen(f) as unknown as Record<string, unknown>, [
        'period',
        'sedeId',
        'coverage',
        'status',
        'createdAt',
      ]),
      totals: { costo: f.totalsCosto } as TotalesCorrida,
    }));
  }

  async ultimaDeAlcance(sedeIds: readonly string[] | null): Promise<CorridaResumenData | null> {
    const empresa = empresaParaConsulta();
    const alcance = sedeIds
      ? or(
          sedeIds.length > 0 ? and(eq(R.coverage, 'sede'), inArray(R.sedeId, [...sedeIds])) : undefined,
          eq(R.coverage, 'all'),
        )
      : undefined;
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(R)
        .where(and(eq(R.businessId, empresa), alcance))
        .orderBy(desc(sql`${R.period} collate "C"`), desc(R.createdAt), desc(R.seq))
        .limit(1),
    );
    return fila ? aResumen(fila) : null;
  }

  async periodoCerradoConEmpleado(periodos: readonly string[], employeeId: string): Promise<string | null> {
    if (periodos.length === 0) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ period: R.period })
        .from(R)
        .where(
          and(
            eq(R.businessId, empresa),
            inArray(R.period, [...periodos]),
            eq(R.status, 'cerrada'),
            inArray(R.id, this.conEmpleados(tx, empresa, [employeeId])),
          ),
        )
        .orderBy(asc(R.seq))
        .limit(1),
    );
    return fila ? fila.period : null;
  }

  async hayCerradaConEmpleados(period: string, employeeIds: readonly string[]): Promise<boolean> {
    if (employeeIds.length === 0) return false;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: R.id })
        .from(R)
        .where(
          and(
            eq(R.businessId, empresa),
            eq(R.period, period),
            eq(R.status, 'cerrada'),
            inArray(R.id, this.conEmpleados(tx, empresa, employeeIds)),
          ),
        )
        .limit(1),
    );
    return !!fila;
  }

  /** Solo `coverage` y `sedeId`. */
  async listarDelPeriodoConEmpleados(period: string, employeeIds: readonly string[]): Promise<CorridaResumenData[]> {
    if (employeeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(R)
        .where(
          and(eq(R.businessId, empresa), eq(R.period, period), inArray(R.id, this.conEmpleados(tx, empresa, employeeIds))),
        )
        .orderBy(asc(R.seq)),
    );
    return filas.map((f) => proyectar<CorridaResumenData>(aResumen(f) as unknown as Record<string, unknown>, ['coverage', 'sedeId']));
  }

  async listarDelPeriodo(period: string): Promise<CorridaData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(R)
        .where(and(eq(R.businessId, empresa), eq(R.period, period)))
        .orderBy(asc(R.seq));
      return this.armar(tx, empresa, filas);
    });
  }

  /** De cada corrida, solo las colillas del empleado y de ellas `employeeId`, `diasTrabajados` y `breakdown`. */
  async colillasDeEmpleado(filtro: FiltroColillasDeEmpleado): Promise<ColillasDeEmpleado[]> {
    if (filtro.periodos.length === 0 || filtro.estados.length === 0) return [];
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select({ id: R.id, period: R.period, slip: S })
        .from(R)
        .innerJoin(S, and(eq(S.businessId, R.businessId), eq(S.runId, R.id)))
        .where(
          and(
            eq(R.businessId, empresa),
            inArray(R.period, [...filtro.periodos]),
            inArray(R.status, [...filtro.estados]),
            eq(S.employeeId, filtro.employeeId),
          ),
        )
        .orderBy(asc(R.seq), asc(S.seq));
      const porCorrida = new Map<string, ColillasDeEmpleado>();
      for (const f of filas) {
        const grupo = porCorrida.get(f.id) ?? { period: f.period, slips: [] };
        grupo.slips.push({
          employeeId: f.slip.employeeId,
          diasTrabajados: f.slip.diasTrabajados,
          breakdown: f.slip.breakdown,
        } as ColillaData);
        porCorrida.set(f.id, grupo);
      }
      return [...porCorrida.values()];
    });
  }

  async crear(nueva: NuevaCorrida): Promise<CorridaData> {
    const empresa = empresaParaConsulta();
    const { slips, totals, ...resto } = nueva;
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .insert(R)
        .values({
          ...limpiar(resto),
          ...columnasDeTotales(totals),
          id: nuevoId(),
          businessId: empresa,
        } as typeof R.$inferInsert)
        .returning();
      await this.insertarColillas(tx, empresa, fila!.id, slips);
      return (await this.armar(tx, empresa, [fila!]))[0]!;
    });
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx(async (tx) => {
      // Padre primero y luego hijas: el mismo orden de bloqueo que las demás escrituras
      // (padre → hijas). Al revés se interbloqueaba con recalcular/anular (auditoría).
      await tx.delete(R).where(and(eq(R.businessId, empresa), eq(R.id, id)));
      await tx.delete(S).where(and(eq(S.businessId, empresa), eq(S.runId, id)));
    });
  }

  /**
   * Reemplaza las colillas y los totales. El `update` de la corrida va primero:
   * toma el bloqueo de la fila y serializa dos recálculos a la vez.
   */
  async reemplazarCalculo(
    id: string,
    calculo: { slips: ColillaData[]; totals: TotalesCorrida },
  ): Promise<CorridaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .update(R)
        .set(columnasDeTotales(calculo.totals))
        .where(and(eq(R.businessId, empresa), eq(R.id, id)))
        .returning();
      if (!fila) return null;
      await tx.delete(S).where(and(eq(S.businessId, empresa), eq(S.runId, id)));
      await this.insertarColillas(tx, empresa, id, calculo.slips);
      return (await this.armar(tx, empresa, [fila]))[0]!;
    });
  }

  fijarPago(id: string, pago: PagoCorrida): Promise<CorridaData | null> {
    return this.modificar(id, columnasDePago(pago));
  }

  cerrar(id: string, cierre: { closedAt: Date; pago?: PagoCorrida }): Promise<CorridaData | null> {
    return this.modificar(id, {
      status: 'cerrada',
      closedAt: cierre.closedAt,
      ...(cierre.pago ? columnasDePago(cierre.pago) : {}),
    });
  }

  reabrir(id: string): Promise<CorridaData | null> {
    return this.modificar(id, { status: 'borrador', closedAt: null, ...SIN_PAGO });
  }

  private async insertarColillas(tx: TxPg, empresa: string, runId: string, slips: ColillaData[]): Promise<void> {
    if (slips.length === 0) return;
    await tx.insert(S).values(
      slips.map((s) => ({ ...limpiar(s), id: nuevoId(), businessId: empresa, runId })) as (typeof S.$inferInsert)[],
    );
  }

  /** Actualiza la corrida y la devuelve con sus colillas. `null` si no existe. */
  private async modificar(id: string, cambios: Partial<typeof R.$inferInsert>): Promise<CorridaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .update(R)
        .set(cambios)
        .where(and(eq(R.businessId, empresa), eq(R.id, id)))
        .returning();
      return fila ? ((await this.armar(tx, empresa, [fila]))[0] ?? null) : null;
    });
  }
}
