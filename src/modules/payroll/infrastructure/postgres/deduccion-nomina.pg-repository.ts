import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  CambiosDeduccion,
  DeduccionData,
  FiltroDeducciones,
  NuevaDeduccion,
  NuevoArrastre,
} from '../../domain/nomina';
import type { DeduccionNominaRepository } from '../../domain/repositories/deduccion-nomina.repository';
import { proyectar } from './comun';
import { payrollDeductions as D } from './payroll.schema';

const plano = (fila: typeof D.$inferSelect) => aPlanoPg<DeduccionData>(fila);

/**
 * Deducciones sobre Postgres (`app.payroll_deductions`). El índice único parcial
 * `arrastre_vivo_unico` deja un solo arrastre vivo por (corrida de origen, empleado).
 */
@Injectable()
export class DeduccionNominaPgRepository implements DeduccionNominaRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(nueva: NuevaDeduccion): Promise<DeduccionData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(D)
        .values({ ...limpiar(nueva), id: nuevoId(), businessId: empresa } as typeof D.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async buscarPorId(id: string): Promise<DeduccionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(D).where(and(eq(D.businessId, empresa), eq(D.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  /** La más reciente primero; a igual `createdAt`, la última en entrar. */
  async listar(filtro: FiltroDeducciones): Promise<DeduccionData[]> {
    if (filtro.sedeIds && filtro.sedeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(
          and(
            eq(D.businessId, empresa),
            filtro.sedeIds ? inArray(D.sedeId, [...filtro.sedeIds]) : undefined,
            filtro.employeeId ? eq(D.employeeId, filtro.employeeId) : undefined,
            filtro.status ? eq(D.status, filtro.status) : undefined,
          ),
        )
        .orderBy(desc(D.createdAt), desc(D.seq)),
    );
    return filas.map(plano);
  }

  async actualizar(id: string, cambios: CambiosDeduccion): Promise<DeduccionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(D.businessId, empresa), eq(D.id, id));
    const valores = limpiar(cambios) as Partial<typeof D.$inferInsert>;
    const fila = await this.pg.tenantTx(async (tx) =>
      Object.keys(valores).length === 0
        ? (await tx.select().from(D).where(donde))[0]
        : (await tx.update(D).set(valores).where(donde).returning())[0],
    );
    return fila ? plano(fila) : null;
  }

  async listarAprobadasDe(employeeIds: readonly string[]): Promise<DeduccionData[]> {
    if (employeeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), inArray(D.employeeId, [...employeeIds]), eq(D.status, 'approved')))
        .orderBy(asc(D.seq)),
    );
    return filas.map(plano);
  }

  async listarDeEmpleadoEnCorridas(employeeId: string, corridaIds: readonly string[]): Promise<DeduccionData[]> {
    if (corridaIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.employeeId, employeeId), inArray(D.appliedRunId, [...corridaIds])))
        .orderBy(asc(D.seq)),
    );
    return filas.map(plano);
  }

  /** Solo `amount` y `source` (lo que pedía el `select` de Mongo). */
  async listarAplicadasDe(corridaId: string): Promise<DeduccionData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.appliedRunId, corridaId), eq(D.status, 'applied')))
        .orderBy(asc(D.seq)),
    );
    return filas.map((f) => proyectar<DeduccionData>(plano(f), ['amount', 'source']));
  }

  /**
   * `update … where status = 'approved'`: dos corridas a la vez no se llevan la
   * misma deducción (la segunda espera el bloqueo y ya no la ve aprobada).
   */
  async aplicarACorrida(ids: readonly string[], corridaId: string, period: string): Promise<number> {
    if (ids.length === 0) return 0;
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .update(D)
        .set({ status: 'applied', appliedRunId: corridaId, appliedPeriod: period })
        .where(and(eq(D.businessId, empresa), inArray(D.id, [...ids]), eq(D.status, 'approved')))
        .returning({ id: D.id }),
    );
    return filas.length;
  }

  async soltarDeCorrida(corridaId: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(D)
        .set({ status: 'approved', appliedRunId: null, appliedPeriod: null })
        .where(and(eq(D.businessId, empresa), eq(D.appliedRunId, corridaId))),
    );
  }

  async buscarAplicadaDeVenta(ventaId: string): Promise<DeduccionData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.source, 'sale'), eq(D.sourceId, ventaId), eq(D.status, 'applied')))
        .orderBy(asc(D.seq))
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  async cancelarDeVenta(ventaId: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(D)
        .set({ status: 'cancelled' })
        .where(
          and(
            eq(D.businessId, empresa),
            eq(D.source, 'sale'),
            eq(D.sourceId, ventaId),
            inArray(D.status, ['pending', 'approved']),
          ),
        ),
    );
  }

  async restaurarDeVenta(ventaId: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(D)
        .set({ status: 'pending' })
        .where(and(eq(D.businessId, empresa), eq(D.source, 'sale'), eq(D.sourceId, ventaId), eq(D.status, 'cancelled'))),
    );
  }

  /**
   * `insert … on conflict do nothing`: `true` si lo creó; `false` si ya había un
   * arrastre vivo de (corrida, empleado), incluido el que ganó una carrera.
   */
  async crearArrastreSiNoExiste(nuevo: NuevoArrastre): Promise<boolean> {
    const empresa = empresaParaConsulta();
    const { corridaId, ...resto } = nuevo;
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .insert(D)
        .values({
          ...limpiar(resto),
          id: nuevoId(),
          businessId: empresa,
          source: 'arrastre',
          sourceId: corridaId,
          status: 'approved',
        } as typeof D.$inferInsert)
        .onConflictDoNothing()
        .returning({ id: D.id }),
    );
    return filas.length > 0;
  }

  async buscarArrastreAplicado(corridaId: string): Promise<DeduccionData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(
          and(eq(D.businessId, empresa), eq(D.source, 'arrastre'), eq(D.sourceId, corridaId), eq(D.status, 'applied')),
        )
        .orderBy(asc(D.seq))
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  /** Sale del índice único: `source_id` pasa a `source_id_anulado` y un nuevo cierre puede crear el vigente. */
  async anularArrastres(corridaId: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(D)
        .set({ status: 'cancelled', sourceIdAnulado: sql`${D.sourceId}`, sourceId: null })
        .where(
          and(
            eq(D.businessId, empresa),
            eq(D.source, 'arrastre'),
            eq(D.sourceId, corridaId),
            inArray(D.status, ['pending', 'approved']),
          ),
        ),
    );
  }
}
