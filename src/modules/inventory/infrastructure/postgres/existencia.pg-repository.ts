import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { ExistenciaData, FiltroSede } from '../../domain/existencias';
import type { ExistenciaRepository } from '../../domain/repositories/existencia.repository';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import { aPlanoPg, condicionSede } from './comun';
import { stockItems } from './inventory.schema';
import { conTx } from './unidad-pg';

const plano = (fila: typeof stockItems.$inferSelect) => aPlanoPg<ExistenciaData>(fila);

/**
 * Existencias sobre Postgres (`app.stock_items`). Los movimientos de cantidad
 * son `set qty = qty ± n` atómicos y el descuento lleva su condición en el
 * mismo `update`: no se lee, se calcula y se escribe.
 */
@Injectable()
export class ExistenciaPgRepository implements ExistenciaRepository {
  constructor(private readonly pg: PostgresService) {}

  async buscar(productoId: string, sedeId: string, unidad?: UnidadDeTrabajo): Promise<ExistenciaData | null> {
    if (!esIdValido(productoId) || !esIdValido(sedeId)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await conTx(this.pg, unidad, (tx) =>
      tx
        .select()
        .from(stockItems)
        .where(
          and(
            eq(stockItems.businessId, empresa),
            eq(stockItems.productId, productoId),
            eq(stockItems.sedeId, sedeId),
          ),
        ),
    );
    return fila ? plano(fila) : null;
  }

  async existe(productoId: string, sedeId: string): Promise<boolean> {
    return (await this.buscar(productoId, sedeId)) !== null;
  }

  async sumar(productoId: string, sedeId: string, qty: number, unidad?: UnidadDeTrabajo): Promise<ExistenciaData> {
    const empresa = empresaParaConsulta();
    // `$inc` con upsert: si no existe se crea con `qty`; si existe, se suma en la misma sentencia.
    const [fila] = await conTx(this.pg, unidad, (tx) =>
      tx
        .insert(stockItems)
        .values({ id: nuevoId(), businessId: empresa, productId: productoId, sedeId, qty })
        .onConflictDoUpdate({
          target: [stockItems.businessId, stockItems.productId, stockItems.sedeId],
          set: { qty: sql`${stockItems.qty} + ${qty}`, updatedAt: new Date() },
        })
        .returning(),
    );
    return plano(fila!);
  }

  async descontarSiHay(
    productoId: string,
    sedeId: string,
    qty: number,
    unidad?: UnidadDeTrabajo,
  ): Promise<ExistenciaData | null> {
    const empresa = empresaParaConsulta();
    // La condición y el descuento van en UNA sentencia: no queda negativo ni con ventas concurrentes.
    const [fila] = await conTx(this.pg, unidad, (tx) =>
      tx
        .update(stockItems)
        .set({ qty: sql`${stockItems.qty} - ${qty}` })
        .where(
          and(
            eq(stockItems.businessId, empresa),
            eq(stockItems.productId, productoId),
            eq(stockItems.sedeId, sedeId),
            gte(stockItems.qty, qty),
          ),
        )
        .returning(),
    );
    return fila ? plano(fila) : null;
  }

  async crear(productoId: string, sedeId: string, qty: number, unidad?: UnidadDeTrabajo): Promise<ExistenciaData> {
    const empresa = empresaParaConsulta();
    const [fila] = await conTx(this.pg, unidad, (tx) =>
      tx
        .insert(stockItems)
        .values({ id: nuevoId(), businessId: empresa, productId: productoId, sedeId, qty })
        .returning(),
    );
    return plano(fila!);
  }

  async listar(filtro: FiltroSede): Promise<ExistenciaData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(stockItems)
        .where(and(eq(stockItems.businessId, empresa), condicionSede(stockItems.sedeId, filtro)))
        .orderBy(desc(stockItems.updatedAt)),
    );
    return filas.map(plano);
  }

  async listarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<ExistenciaData[]> {
    if (!esIdValido(productoId)) return [];
    const empresa = empresaParaConsulta();
    const filas = await conTx(this.pg, unidad, (tx) =>
      tx
        .select()
        .from(stockItems)
        .where(and(eq(stockItems.businessId, empresa), eq(stockItems.productId, productoId))),
    );
    return filas.map(plano);
  }

  async ponerEnCero(id: string, unidad?: UnidadDeTrabajo): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await conTx(this.pg, unidad, (tx) =>
      tx
        .update(stockItems)
        .set({ qty: 0 })
        .where(and(eq(stockItems.businessId, empresa), eq(stockItems.id, id))),
    );
  }

  async eliminarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<void> {
    if (!esIdValido(productoId)) return;
    const empresa = empresaParaConsulta();
    await conTx(this.pg, unidad, (tx) =>
      tx
        .delete(stockItems)
        .where(and(eq(stockItems.businessId, empresa), eq(stockItems.productId, productoId))),
    );
  }

  async sumarPorProducto(productoIds: string[], filtro: FiltroSede): Promise<Map<string, number>> {
    if (productoIds.length === 0) return new Map();
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ productId: stockItems.productId, qty: sql<string>`sum(${stockItems.qty})` })
        .from(stockItems)
        .where(
          and(
            eq(stockItems.businessId, empresa),
            inArray(stockItems.productId, productoIds),
            condicionSede(stockItems.sedeId, filtro),
          ),
        )
        .groupBy(stockItems.productId),
    );
    return new Map(filas.map((f) => [f.productId, Number(f.qty)]));
  }
}
