import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lte, ne } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, conDuplicado, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import {
  LiquidacionAprobadaDuplicadaError,
  type LiquidacionData,
  type NuevaLiquidacion,
} from '../../domain/nomina';
import type { LiquidacionRepository } from '../../domain/repositories/liquidacion.repository';
import { proyectar } from './comun';
import { payrollLiquidaciones as L } from './payroll.schema';

/** Fila → liquidación del dominio: el pago `{medio, fecha}` sale como subobjeto, solo si lo hay. */
function plano(fila: typeof L.$inferSelect): LiquidacionData {
  const { pagoMedio, pagoFecha, ...resto } = fila;
  const base = aPlanoPg<LiquidacionData>(resto);
  if (pagoMedio != null && pagoFecha != null) base.pago = { medio: pagoMedio, fecha: pagoFecha };
  return base;
}

/**
 * Liquidaciones sobre Postgres (`app.payroll_liquidaciones`). El índice único
 * parcial `liquidacion_aprobada_por_empleado` deja una sola aprobada por empleado.
 */
@Injectable()
export class LiquidacionPgRepository implements LiquidacionRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(nueva: NuevaLiquidacion): Promise<LiquidacionData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(L)
        .values({ ...limpiar(nueva), id: nuevoId(), businessId: empresa } as typeof L.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async buscarPorId(id: string): Promise<LiquidacionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(L).where(and(eq(L.businessId, empresa), eq(L.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  /** La más reciente primero, hasta 100. */
  async listar(filtro: { employeeIds?: readonly string[] }): Promise<LiquidacionData[]> {
    if (filtro.employeeIds && filtro.employeeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(L)
        .where(and(eq(L.businessId, empresa), filtro.employeeIds ? inArray(L.employeeId, [...filtro.employeeIds]) : undefined))
        .orderBy(desc(L.createdAt), desc(L.seq))
        .limit(100),
    );
    return filas.map(plano);
  }

  /** Solo la fecha de retiro (lo que pedía el `select` de Mongo). */
  async buscarAprobadaDe(employeeId: string): Promise<LiquidacionData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(L)
        .where(and(eq(L.businessId, empresa), eq(L.employeeId, employeeId), eq(L.estado, 'aprobada')))
        .limit(1),
    );
    return fila ? proyectar<LiquidacionData>(plano(fila), ['fechaRetiro']) : null;
  }

  async buscarAprobadaConRetiroEntre(employeeId: string, desde: string, hasta: string): Promise<LiquidacionData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(L)
        .where(
          and(
            eq(L.businessId, empresa),
            eq(L.employeeId, employeeId),
            eq(L.estado, 'aprobada'),
            gte(L.fechaRetiro, desde),
            lte(L.fechaRetiro, hasta),
          ),
        )
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  /** Solo `employeeId` y `breakdown.rentaExenta25Indemnizacion` (lo que pedía el `select` de Mongo). */
  async listarVigentesDelRetiro(desde: string, hasta: string): Promise<LiquidacionData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(L)
        .where(
          and(
            eq(L.businessId, empresa),
            gte(L.fechaRetiro, desde),
            lte(L.fechaRetiro, hasta),
            inArray(L.estado, ['borrador', 'aprobada']),
          ),
        )
        .orderBy(asc(L.seq)),
    );
    return filas.map((f) => {
      const p = plano(f);
      const salida = proyectar<LiquidacionData>(p, ['employeeId']);
      const renta = (f.breakdown as unknown as Record<string, unknown> | null)?.rentaExenta25Indemnizacion;
      if (renta !== undefined) (salida as unknown as { breakdown: unknown }).breakdown = { rentaExenta25Indemnizacion: renta };
      return salida;
    });
  }

  /**
   * Candado: `update … where estado = 'borrador' returning`; de dos aprobaciones a
   * la vez, una sola gana. El índice único parcial rechaza una segunda aprobada.
   */
  async aprobar(
    id: string,
    pago: { medio: string; fecha: string },
    aprobadaPor: string | undefined,
  ): Promise<LiquidacionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await conDuplicado(
      () =>
        this.pg.tenantTx((tx) =>
          tx
            .update(L)
            .set({
              estado: 'aprobada',
              pagoMedio: pago.medio,
              pagoFecha: pago.fecha,
              aprobadaEn: new Date(),
              ...(aprobadaPor === undefined ? {} : { aprobadaPor: aprobadaPor.trim() }),
            })
            .where(and(eq(L.businessId, empresa), eq(L.id, id), eq(L.estado, 'borrador')))
            .returning(),
        ),
      () => new LiquidacionAprobadaDuplicadaError(),
    );
    return fila ? plano(fila) : null;
  }

  /** Candado: `update … where estado <> 'anulada' returning`. */
  async anular(id: string, anuladaPor: string | undefined): Promise<LiquidacionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .update(L)
        .set({ estado: 'anulada', anuladaEn: new Date(), ...(anuladaPor === undefined ? {} : { anuladaPor: anuladaPor.trim() }) })
        .where(and(eq(L.businessId, empresa), eq(L.id, id), ne(L.estado, 'anulada')))
        .returning(),
    );
    return fila ? plano(fila) : null;
  }
}
