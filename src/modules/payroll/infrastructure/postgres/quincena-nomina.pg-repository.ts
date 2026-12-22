import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, conDuplicado, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import {
  QuincenaDuplicadaError,
  type LineaQuincenaData,
  type NuevaQuincena,
  type QuincenaData,
} from '../../domain/nomina';
import type { QuincenaNominaRepository } from '../../domain/repositories/quincena-nomina.repository';
import { proyectar } from './comun';
import { payrollQuincenaLineas as LN, payrollQuincenas as Q } from './payroll.schema';

type Fila = typeof Q.$inferSelect;

/** Fila de línea → línea del dominio (sin llaves ni copias del padre ni campos vacíos). */
function aLinea(f: typeof LN.$inferSelect): LineaQuincenaData {
  const { quincenaId: _q, period: _p, estado: _e, id: _i, ...resto } = f;
  const plano = aPlanoPg<Record<string, unknown>>(resto);
  delete plano._id;
  return plano as unknown as LineaQuincenaData;
}

/** Fila de quincena → quincena del dominio, con su pago como subobjeto. `sedeId` nulo se conserva (toda la empresa). */
function aQuincena(f: Fila, lineas: LineaQuincenaData[]): QuincenaData {
  const { pagoMedio, pagoFecha, ...resto } = f;
  const base = aPlanoPg<QuincenaData>(resto, ['sedeId']);
  base.pago = { medio: pagoMedio, fecha: pagoFecha };
  base.lineas = lineas;
  return base;
}

/**
 * Pagos de quincena sobre Postgres (`app.payroll_quincenas` + hija
 * `payroll_quincena_lineas`). El índice único parcial `quincena_viva_unica` sobre
 * las líneas deja una sola quincena pagada por (mes, trabajador).
 */
@Injectable()
export class QuincenaNominaPgRepository implements QuincenaNominaRepository {
  constructor(private readonly pg: PostgresService) {}

  /** Quincenas con sus líneas (en el orden en que entraron). Misma `tx`. */
  private async armar(tx: TxPg, empresa: string, filas: Fila[]): Promise<QuincenaData[]> {
    if (filas.length === 0) return [];
    const lineas = await tx
      .select()
      .from(LN)
      .where(and(eq(LN.businessId, empresa), inArray(LN.quincenaId, filas.map((f) => f.id))))
      .orderBy(asc(LN.seq));
    const porQuincena = new Map<string, LineaQuincenaData[]>();
    for (const l of lineas) {
      const lista = porQuincena.get(l.quincenaId) ?? [];
      lista.push(aLinea(l));
      porQuincena.set(l.quincenaId, lista);
    }
    return filas.map((f) => aQuincena(f, porQuincena.get(f.id) ?? []));
  }

  private filasConEmpleado(tx: TxPg, empresa: string, period: string, empleados: readonly string[]) {
    return tx
      .select({ id: LN.quincenaId })
      .from(LN)
      .where(and(eq(LN.businessId, empresa), eq(LN.period, period), inArray(LN.employeeId, [...empleados])));
  }

  async crear(nueva: NuevaQuincena): Promise<QuincenaData> {
    const empresa = empresaParaConsulta();
    const { lineas, pago, ...resto } = nueva;
    return conDuplicado(
      () =>
        this.pg.tenantTx(async (tx) => {
          const [fila] = await tx
            .insert(Q)
            .values({
              ...limpiar(resto),
              pagoMedio: pago.medio,
              pagoFecha: pago.fecha,
              id: nuevoId(),
              businessId: empresa,
            } as typeof Q.$inferInsert)
            .returning();
          if (lineas.length > 0) {
            await tx.insert(LN).values(
              lineas.map((l) => ({
                ...limpiar(l),
                id: nuevoId(),
                businessId: empresa,
                quincenaId: fila!.id,
                period: fila!.period,
                estado: fila!.estado,
              })) as (typeof LN.$inferInsert)[],
            );
          }
          return (await this.armar(tx, empresa, [fila!]))[0]!;
        }),
      // Dos pagos a la vez (doble clic): el índice deja pasar solo uno.
      () => new QuincenaDuplicadaError(),
    );
  }

  async buscarPorId(id: string): Promise<QuincenaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx.select().from(Q).where(and(eq(Q.businessId, empresa), eq(Q.id, id)));
      return (await this.armar(tx, empresa, filas))[0] ?? null;
    });
  }

  /** Solo `lineas.employeeId` y `lineas.neto` (todas las líneas de la quincena, como el `select` de Mongo). */
  async listarPagadasConEmpleados(period: string, employeeIds: readonly string[]): Promise<QuincenaData[]> {
    if (employeeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const quincenas = await this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(Q)
        .where(
          and(
            eq(Q.businessId, empresa),
            eq(Q.period, period),
            eq(Q.estado, 'pagada'),
            inArray(Q.id, this.filasConEmpleado(tx, empresa, period, employeeIds)),
          ),
        )
        .orderBy(asc(Q.seq));
      return this.armar(tx, empresa, filas);
    });
    return quincenas.map((q) =>
      proyectar<QuincenaData>({ ...q, lineas: q.lineas.map((l) => ({ employeeId: l.employeeId, neto: l.neto })) }, ['lineas']),
    );
  }

  /** Completas (con el pago). */
  async listarPagadasDeEmpleado(period: string, employeeId: string): Promise<QuincenaData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(Q)
        .where(
          and(
            eq(Q.businessId, empresa),
            eq(Q.period, period),
            eq(Q.estado, 'pagada'),
            inArray(Q.id, this.filasConEmpleado(tx, empresa, period, [employeeId])),
          ),
        )
        .orderBy(asc(Q.seq));
      return this.armar(tx, empresa, filas);
    });
  }

  /** Solo `coverage`, `sedeId` y `lineas.employeeId/employeeName`. */
  async listarPagadasDelPeriodo(period: string): Promise<QuincenaData[]> {
    const empresa = empresaParaConsulta();
    const quincenas = await this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(Q)
        .where(and(eq(Q.businessId, empresa), eq(Q.period, period), eq(Q.estado, 'pagada')))
        .orderBy(asc(Q.seq));
      return this.armar(tx, empresa, filas);
    });
    return quincenas.map(
      (q) =>
        ({
          id: q.id,
          _id: q._id,
          coverage: q.coverage,
          sedeId: q.sedeId ?? null,
          lineas: q.lineas.map((l) => ({
            employeeId: l.employeeId,
            ...(l.employeeName === undefined ? {} : { employeeName: l.employeeName }),
          })),
        }) as unknown as QuincenaData,
    );
  }

  /** La más reciente primero, hasta 50. */
  async listar(filtro: { period?: string; sedeIds?: readonly string[] | null }): Promise<QuincenaData[]> {
    if (filtro.sedeIds && filtro.sedeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(Q)
        .where(
          and(
            eq(Q.businessId, empresa),
            filtro.period ? eq(Q.period, filtro.period) : undefined,
            filtro.sedeIds ? eq(Q.coverage, 'sede') : undefined,
            filtro.sedeIds ? inArray(Q.sedeId, [...filtro.sedeIds]) : undefined,
          ),
        )
        .orderBy(desc(Q.createdAt), desc(Q.seq))
        .limit(50);
      return this.armar(tx, empresa, filas);
    });
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx(async (tx) => {
      // Padre primero y luego hijas: el mismo orden de bloqueo que las demás escrituras
      // (padre → hijas). Al revés se interbloqueaba con recalcular/anular (auditoría).
      await tx.delete(Q).where(and(eq(Q.businessId, empresa), eq(Q.id, id)));
      await tx.delete(LN).where(and(eq(LN.businessId, empresa), eq(LN.quincenaId, id)));
    });
  }

  async anular(
    id: string,
    anulacion: { anuladaPor?: string; anuladaEn: Date; motivoAnulacion?: string },
  ): Promise<QuincenaData | null> {
    return this.cambiarEstado(id, 'anulada', {
      anuladaPor: anulacion.anuladaPor?.trim() ?? null,
      anuladaEn: anulacion.anuladaEn,
      motivoAnulacion: anulacion.motivoAnulacion?.trim() ?? null,
    });
  }

  /** Vuelve a pagada y quita las huellas de la anulación. Si ya hay otra pagada del trabajador en el mes, el índice único lo rechaza. */
  async restaurar(id: string): Promise<QuincenaData | null> {
    return this.cambiarEstado(id, 'pagada', { anuladaPor: null, anuladaEn: null, motivoAnulacion: null });
  }

  /** Cambia el estado del pago y el de sus líneas (el índice único parcial vive en las líneas). */
  private async cambiarEstado(
    id: string,
    estado: 'pagada' | 'anulada',
    huellas: Partial<typeof Q.$inferInsert>,
  ): Promise<QuincenaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .update(Q)
        .set({ ...huellas, estado })
        .where(and(eq(Q.businessId, empresa), eq(Q.id, id)))
        .returning();
      if (!fila) return null;
      await tx
        .update(LN)
        .set({ estado })
        .where(and(eq(LN.businessId, empresa), eq(LN.quincenaId, id)));
      return (await this.armar(tx, empresa, [fila]))[0]!;
    });
  }
}
