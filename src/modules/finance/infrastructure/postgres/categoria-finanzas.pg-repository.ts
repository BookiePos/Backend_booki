import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  CambiosCategoriaFinanzas,
  CategoriaFinanzasData,
  NuevaCategoriaFinanzas,
} from '../../domain/finanzas';
import type { CategoriaFinanzasRepository } from '../../domain/repositories/categoria-finanzas.repository';
import { aPlanoPg, binario, limpiar } from './comun';
import { financeCategories as C } from './finance.schema';

const NULOS = ['autoSource'];
const plano = (fila: typeof C.$inferSelect) => aPlanoPg<CategoriaFinanzasData>(fila, NULOS);

/** Categorías de finanzas sobre Postgres (`app.finance_categories`). */
@Injectable()
export class CategoriaFinanzasPgRepository implements CategoriaFinanzasRepository {
  constructor(private readonly pg: PostgresService) {}

  async contarDelSistema(): Promise<number> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx.select({ id: C.id }).from(C).where(and(eq(C.businessId, empresa), eq(C.system, true))),
    );
    return filas.length;
  }

  async sembrar(categorias: NuevaCategoriaFinanzas[]): Promise<void> {
    if (categorias.length === 0) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx.insert(C).values(
        categorias.map((c) => ({
          ...limpiar(c),
          id: nuevoId(),
          businessId: empresa,
          createdAt: new Date(),
        })) as (typeof C.$inferInsert)[],
      ),
    );
  }

  async listar(): Promise<CategoriaFinanzasData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(C)
        .where(eq(C.businessId, empresa))
        .orderBy(asc(binario(C.kind)), asc(binario(C.name)), asc(C.id)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<CategoriaFinanzasData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(C).where(and(eq(C.businessId, empresa), eq(C.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async crear(nueva: NuevaCategoriaFinanzas): Promise<CategoriaFinanzasData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(C)
        .values({ ...limpiar(nueva), id: nuevoId(), businessId: empresa } as typeof C.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: CambiosCategoriaFinanzas): Promise<CategoriaFinanzasData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(C.businessId, empresa), eq(C.id, id));
    const valores = limpiar(cambios) as Partial<typeof C.$inferInsert>;
    const fila = await this.pg.tenantTx(async (tx) =>
      Object.keys(valores).length === 0
        ? (await tx.select().from(C).where(donde))[0]
        : (await tx.update(C).set(valores).where(donde).returning())[0],
    );
    return fila ? plano(fila) : null;
  }
}
