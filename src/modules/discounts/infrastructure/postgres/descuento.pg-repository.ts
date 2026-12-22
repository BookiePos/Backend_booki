import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, binario, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { CambiosDescuento, DescuentoData, NuevoDescuento } from '../../domain/discount';
import type { DescuentoRepository } from '../../domain/repositories/descuento.repository';
import { discounts as D } from './discounts.schema';

const plano = (fila: typeof D.$inferSelect) => aPlanoPg<DescuentoData>(fila);

/** Descuentos por sede sobre Postgres (`app.discounts`). */
@Injectable()
export class DescuentoPgRepository implements DescuentoRepository {
  constructor(private readonly pg: PostgresService) {}

  async listarDeSede(sedeId: string): Promise<DescuentoData[]> {
    const empresa = empresaParaConsulta();
    // Activos primero (`active: -1` en Mongo), luego nombre; `seq` desempata.
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.sedeId, sedeId)))
        .orderBy(desc(D.active), asc(binario(D.name)), asc(D.seq)),
    );
    return filas.map(plano);
  }

  async activosDeSede(sedeId: string, ids: readonly string[]): Promise<DescuentoData[]> {
    const validos = ids.filter(esIdValido);
    if (validos.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.sedeId, sedeId), eq(D.active, true), inArray(D.id, validos)))
        .orderBy(asc(D.seq)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<DescuentoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) => tx.select().from(D).where(and(eq(D.businessId, empresa), eq(D.id, id))));
    return fila ? plano(fila) : null;
  }

  async crear(nuevo: NuevoDescuento): Promise<DescuentoData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(D)
        .values({ ...limpiar(nuevo), id: nuevoId(), businessId: empresa } as typeof D.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: CambiosDescuento): Promise<DescuentoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(D.businessId, empresa), eq(D.id, id));
    // Solo estos cuatro campos son editables (como el repositorio de Mongo).
    const { name, type, value, active } = cambios;
    const valores = limpiar({ name, type, value, active }) as Partial<typeof D.$inferInsert>;
    const fila = await this.pg.tenantTx(async (tx) =>
      Object.keys(valores).length === 0
        ? (await tx.select().from(D).where(donde))[0]
        : (await tx.update(D).set(valores).where(donde).returning())[0],
    );
    return fila ? plano(fila) : null;
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(D).where(and(eq(D.businessId, empresa), eq(D.id, id))));
  }
}
