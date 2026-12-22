import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  CambiosGastoRecurrente,
  GastoRecurrenteData,
  NuevoGastoRecurrente,
} from '../../domain/finanzas';
import type { GastoRecurrenteRepository } from '../../domain/repositories/gasto-recurrente.repository';
import { aPlanoPg, binario, condicionSedes, limpiar } from './comun';
import { financeRecurringExpenses as P } from './finance.schema';

const NULOS = ['endDate', 'lastGeneratedDate'];
const plano = (fila: typeof P.$inferSelect) => aPlanoPg<GastoRecurrenteData>(fila, NULOS);

/** Plantillas de gastos recurrentes sobre Postgres (`app.finance_recurring_expenses`). */
@Injectable()
export class GastoRecurrentePgRepository implements GastoRecurrenteRepository {
  constructor(private readonly pg: PostgresService) {}

  async listar(filtro: {
    sedeIds?: readonly string[] | null;
    activa?: boolean;
  }): Promise<GastoRecurrenteData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(P)
        .where(
          and(
            eq(P.businessId, empresa),
            condicionSedes(P.sedeId, filtro.sedeIds),
            filtro.activa !== undefined ? eq(P.active, filtro.activa) : undefined,
          ),
        )
        .orderBy(desc(P.active), asc(binario(P.concept)), asc(P.id)),
    );
    return filas.map(plano);
  }

  async listarActivas(filtro: {
    soloAutomaticas?: boolean;
    sedeIds?: readonly string[] | null;
  }): Promise<GastoRecurrenteData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(P)
        .where(
          and(
            eq(P.businessId, empresa),
            eq(P.active, true),
            filtro.soloAutomaticas ? eq(P.autoGenerate, true) : undefined,
            condicionSedes(P.sedeId, filtro.sedeIds),
          ),
        )
        .orderBy(asc(P.id)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<GastoRecurrenteData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(P).where(and(eq(P.businessId, empresa), eq(P.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async crear(nueva: NuevoGastoRecurrente): Promise<GastoRecurrenteData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(P)
        .values({ ...limpiar(nueva, ['createdByEmail']), id: nuevoId(), businessId: empresa } as typeof P.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async actualizar(
    id: string,
    cambios: CambiosGastoRecurrente & { lastGeneratedDate?: string | null },
  ): Promise<GastoRecurrenteData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(P.businessId, empresa), eq(P.id, id));
    const valores = limpiar(cambios) as Partial<typeof P.$inferInsert>;
    const fila = await this.pg.tenantTx(async (tx) =>
      Object.keys(valores).length === 0
        ? (await tx.select().from(P).where(donde))[0]
        : (await tx.update(P).set(valores).where(donde).returning())[0],
    );
    return fila ? plano(fila) : null;
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(P).where(and(eq(P.businessId, empresa), eq(P.id, id))));
  }
}
