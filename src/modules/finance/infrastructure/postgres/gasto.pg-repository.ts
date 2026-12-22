import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  CambiosGasto,
  FiltroGastos,
  GastoData,
  GastoParaResultados,
  NuevoGasto,
} from '../../domain/finanzas';
import type { GastoRepository } from '../../domain/repositories/gasto.repository';
import { aPlanoPg, conDuplicado, condicionSedes, limpiar } from './comun';
import { financeExpenses as G } from './finance.schema';

const NULOS = ['recurringTemplateId', 'recurringPeriod'];
const plano = (fila: typeof G.$inferSelect) => aPlanoPg<GastoData>(fila, NULOS);

/**
 * Gastos sobre Postgres (`app.finance_expenses`). El índice único parcial
 * (empresa, plantilla, ocurrencia) hace idempotente la generación recurrente;
 * el 23505 sale como `RegistroDuplicadoError`.
 */
@Injectable()
export class GastoPgRepository implements GastoRepository {
  constructor(private readonly pg: PostgresService) {}

  async listar(filtro: FiltroGastos): Promise<GastoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(G)
        .where(
          and(
            eq(G.businessId, empresa),
            condicionSedes(G.sedeId, filtro.sedeIds),
            filtro.desde ? gte(G.date, filtro.desde) : undefined,
            filtro.hasta ? lte(G.date, filtro.hasta) : undefined,
            filtro.estado ? eq(G.status, filtro.estado) : undefined,
          ),
        )
        // Más reciente primero: fecha, luego creación, y `seq` para que un empate sea estable.
        .orderBy(desc(G.date), desc(G.createdAt), desc(G.seq)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<GastoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(G).where(and(eq(G.businessId, empresa), eq(G.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async crear(nuevo: NuevoGasto): Promise<GastoData> {
    const empresa = empresaParaConsulta();
    const [fila] = await conDuplicado(() =>
      this.pg.tenantTx((tx) =>
        tx
          .insert(G)
          .values({
            ...limpiar(nuevo, ['recurringPeriod', 'createdByEmail']),
            id: nuevoId(),
            businessId: empresa,
          } as typeof G.$inferInsert)
          .returning(),
      ),
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: CambiosGasto): Promise<GastoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(G.businessId, empresa), eq(G.id, id));
    const valores = limpiar(cambios, ['recurringPeriod']) as Partial<typeof G.$inferInsert>;
    const fila = await conDuplicado(() =>
      this.pg.tenantTx(async (tx) =>
        Object.keys(valores).length === 0
          ? (await tx.select().from(G).where(donde))[0]
          : (await tx.update(G).set(valores).where(donde).returning())[0],
      ),
    );
    return fila ? plano(fila) : null;
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(G).where(and(eq(G.businessId, empresa), eq(G.id, id))));
  }

  async listarParaResultados(filtro: {
    desde: string;
    hasta: string;
    sedeIds: readonly string[] | null;
    categoriaId?: string;
  }): Promise<GastoParaResultados[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({
          id: G.id,
          sedeId: G.sedeId,
          categoryId: G.categoryId,
          categoryName: G.categoryName,
          date: G.date,
          amount: G.amount,
          taxAmount: G.taxAmount,
        })
        .from(G)
        .where(
          and(
            eq(G.businessId, empresa),
            gte(G.date, filtro.desde),
            lte(G.date, filtro.hasta),
            condicionSedes(G.sedeId, filtro.sedeIds),
            filtro.categoriaId ? eq(G.categoryId, filtro.categoriaId) : undefined,
          ),
        )
        .orderBy(G.date, G.seq),
    );
    return filas.map((f) => aPlanoPg<GastoParaResultados>(f));
  }

  async listarRecurrentes(filtro: {
    desde: string;
    hasta: string;
    sedeIds: readonly string[] | null;
  }): Promise<{ amount: number }[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx((tx) =>
      tx
        .select({ amount: G.amount })
        .from(G)
        .where(
          and(
            eq(G.businessId, empresa),
            eq(G.recurring, true),
            gte(G.date, filtro.desde),
            lte(G.date, filtro.hasta),
            condicionSedes(G.sedeId, filtro.sedeIds),
          ),
        )
        .orderBy(G.seq),
    );
  }
}
