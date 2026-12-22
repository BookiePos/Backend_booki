import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  CambiosOrdenProduccion,
  CierreOrden,
  CosteoOrden,
  NuevaOrdenProduccion,
  OrdenProduccionData,
  UltimaOrdenTerminada,
} from '../../domain/produccion';
import { OPEN_PRODUCTION_STATUSES, type ProductionOrderStatus } from '../../domain/production.constants';
import type { OrdenProduccionRepository } from '../../domain/repositories/orden-produccion.repository';
import { aPlanoPg, condicionSedes, limpiar } from '../../../finance/infrastructure/postgres/comun';
import { productionOrders as O } from './production.schema';

const plano = (fila: typeof O.$inferSelect): OrdenProduccionData => aPlanoPg<OrdenProduccionData>(fila);

/** Órdenes de producción sobre Postgres (`production_orders`; insumos en `jsonb`). */
@Injectable()
export class OrdenProduccionPgRepository implements OrdenProduccionRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(nueva: NuevaOrdenProduccion): Promise<OrdenProduccionData> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .insert(O)
        .values({ ...limpiar(nueva), id: nuevoId(), businessId: empresa } as typeof O.$inferInsert)
        .returning();
      return plano(fila!);
    });
  }

  async listar(filtro: {
    sedeIds: readonly string[] | null;
    estado?: ProductionOrderStatus;
  }): Promise<OrdenProduccionData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(O)
        .where(
          and(
            eq(O.businessId, empresa),
            condicionSedes(O.sedeId, filtro.sedeIds),
            filtro.estado ? eq(O.status, filtro.estado) : undefined,
          ),
        )
        .orderBy(desc(O.createdAt), desc(O.seq)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<OrdenProduccionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) => tx.select().from(O).where(and(eq(O.businessId, empresa), eq(O.id, id))));
    return fila ? plano(fila) : null;
  }

  async buscarPorNumeros(numeros: readonly string[]): Promise<OrdenProduccionData[]> {
    if (numeros.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx.select().from(O).where(and(eq(O.businessId, empresa), inArray(O.number, [...numeros]))),
    );
    return filas.map(plano);
  }

  async actualizar(id: string, cambios: CambiosOrdenProduccion): Promise<OrdenProduccionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const set: Record<string, unknown> = limpiar({ date: cambios.date, note: cambios.note, plannedQty: cambios.plannedQty });
    if (cambios.insumos) {
      set.lines = cambios.insumos.lines;
      set.extraCost = cambios.insumos.extraCost;
      set.packagingCost = cambios.insumos.packagingCost;
      // Sin receta de origen, Mongo quitaba el campo: aquí queda nulo.
      set.bomId = cambios.insumos.bomId ?? null;
    }
    return this.pg.tenantTx(async (tx) => {
      if (Object.keys(set).length === 0) return this.cargar(tx, empresa, id);
      const [fila] = await tx
        .update(O)
        .set(set)
        .where(and(eq(O.businessId, empresa), eq(O.id, id)))
        .returning();
      return fila ? plano(fila) : null;
    });
  }

  private async cargar(tx: TxPg, empresa: string, id: string): Promise<OrdenProduccionData | null> {
    const [fila] = await tx.select().from(O).where(and(eq(O.businessId, empresa), eq(O.id, id)));
    return fila ? plano(fila) : null;
  }

  async cambiarEstado(id: string, estado: ProductionOrderStatus): Promise<OrdenProduccionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .update(O)
        .set({ status: estado })
        .where(and(eq(O.businessId, empresa), eq(O.id, id)))
        .returning(),
    );
    return fila ? plano(fila) : null;
  }

  async reservarCierre(id: string, cierre: CierreOrden): Promise<OrdenProduccionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      // Candado: `update … where status in (abiertos) returning`. Si otra llamada ya
      // cerró la orden (o lo hace a la vez: la segunda espera el bloqueo y reevalúa
      // el estado), no devuelve fila y el servicio no vuelve a mover stock.
      const [fila] = await tx
        .update(O)
        .set({
          ...limpiar({
            producedQty: cierre.producedQty,
            extraCost: cierre.extraCost,
            packagingCost: cierre.packagingCost,
            lotCode: cierre.lotCode,
            expiresAt: cierre.expiresAt,
            note: cierre.note,
            completedByEmail: cierre.completedByEmail,
          }),
          status: 'done',
          completedAt: cierre.completedAt,
        })
        .where(and(eq(O.businessId, empresa), eq(O.id, id), inArray(O.status, OPEN_PRODUCTION_STATUSES)))
        .returning();
      if (!fila) return null;
      // La fila quedó bloqueada por esta transacción: sus renglones no cambian bajo nuestros pies.
      const lines = fila.lines.map((l, i) => (i < cierre.consumidos.length ? { ...l, qtyConsumed: cierre.consumidos[i]! } : l));
      const [cerrada] = await tx
        .update(O)
        .set({ lines })
        .where(and(eq(O.businessId, empresa), eq(O.id, id)))
        .returning();
      return plano(cerrada!);
    });
  }

  async registrarCosteo(id: string, costeo: CosteoOrden): Promise<OrdenProduccionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      // `for update`: los renglones se reescriben a partir de lo leído.
      const [actual] = await tx
        .select()
        .from(O)
        .where(and(eq(O.businessId, empresa), eq(O.id, id)))
        .for('update');
      if (!actual) return null;
      const lines = actual.lines.map((l, i) => {
        const r = costeo.renglones[i];
        return r ? { ...l, subtotal: r.subtotal, unitCost: r.unitCost } : l;
      });
      const [fila] = await tx
        .update(O)
        .set({ materialsCost: costeo.materialsCost, totalCost: costeo.totalCost, unitCost: costeo.unitCost, lines })
        .where(and(eq(O.businessId, empresa), eq(O.id, id)))
        .returning();
      return plano(fila!);
    });
  }

  async ultimasTerminadasPorProducto(productIds: readonly string[]): Promise<UltimaOrdenTerminada[]> {
    if (productIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(O)
        .where(and(eq(O.businessId, empresa), inArray(O.productId, [...productIds]), eq(O.status, 'done')))
        // Como `$sort completedAt: -1` + `$first`: la más reciente; sin fecha, al final.
        .orderBy(sql`${O.completedAt} desc nulls last`, desc(O.seq)),
    );
    const vistas = new Map<string, UltimaOrdenTerminada>();
    for (const f of filas) {
      if (vistas.has(f.productId)) continue;
      const u: UltimaOrdenTerminada = {
        productId: f.productId,
        id: f.id,
        number: f.number,
        date: f.date,
        producedQty: f.producedQty,
        unitCost: f.unitCost,
        totalCost: f.totalCost,
      };
      if (f.completedAt != null) u.completedAt = f.completedAt;
      vistas.set(f.productId, u);
    }
    return [...vistas.values()];
  }
}
