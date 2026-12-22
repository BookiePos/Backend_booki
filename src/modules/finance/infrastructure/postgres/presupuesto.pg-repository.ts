import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  CambiosPresupuesto,
  LineaPresupuestoData,
  NuevoPresupuesto,
  PresupuestoData,
} from '../../domain/finanzas';
import type { PresupuestoRepository } from '../../domain/repositories/presupuesto.repository';
import { aPlanoPg, binario, condicionSedesOConsolidadas, limpiar } from './comun';
import { financeBudgets as B } from './finance.schema';

const aLineas = (lineas: readonly LineaPresupuestoData[]): LineaPresupuestoData[] =>
  lineas.map((l) => ({
    categoryId: l.categoryId,
    categoryName: l.categoryName,
    kind: l.kind,
    monthly: l.monthly,
  }));

const plano = (fila: typeof B.$inferSelect) => aPlanoPg<PresupuestoData>(fila, ['sedeId']);

/** Presupuestos anuales sobre Postgres (`app.finance_budgets`); las líneas van en jsonb. */
@Injectable()
export class PresupuestoPgRepository implements PresupuestoRepository {
  constructor(private readonly pg: PostgresService) {}

  async listar(filtro: {
    sedeIds: readonly string[] | null;
    fiscalYear?: number;
  }): Promise<PresupuestoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(B)
        .where(
          and(
            eq(B.businessId, empresa),
            filtro.fiscalYear ? eq(B.fiscalYear, filtro.fiscalYear) : undefined,
            condicionSedesOConsolidadas(B.sedeId, filtro.sedeIds),
          ),
        )
        .orderBy(desc(B.fiscalYear), asc(binario(B.name)), asc(B.id)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<PresupuestoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(B).where(and(eq(B.businessId, empresa), eq(B.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async crear(nuevo: NuevoPresupuesto): Promise<PresupuestoData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(B)
        .values({
          ...limpiar({ ...nuevo, lines: undefined }, ['createdByEmail']),
          sedeId: nuevo.sedeId ? nuevo.sedeId : null,
          lines: aLineas(nuevo.lines),
          id: nuevoId(),
          businessId: empresa,
        } as typeof B.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: CambiosPresupuesto): Promise<PresupuestoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(B.businessId, empresa), eq(B.id, id));
    const valores: Partial<typeof B.$inferInsert> = {
      ...(limpiar({ name: cambios.name, scenario: cambios.scenario, status: cambios.status }) as object),
      ...(cambios.lines !== undefined ? { lines: aLineas(cambios.lines) } : {}),
    };
    const fila = await this.pg.tenantTx(async (tx) =>
      Object.keys(valores).length === 0
        ? (await tx.select().from(B).where(donde))[0]
        : (await tx.update(B).set(valores).where(donde).returning())[0],
    );
    return fila ? plano(fila) : null;
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(B).where(and(eq(B.businessId, empresa), eq(B.id, id))));
  }
}
