import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, lte, notInArray, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  FiltroSede,
  MovimientoData,
  NuevoMovimiento,
  ResumenMuestra,
} from '../../domain/existencias';
import type { MovimientoRepository } from '../../domain/repositories/movimiento.repository';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import { aPlanoPg, condicionSede, recortar } from './comun';
import { stockMovements } from './inventory.schema';
import { conTx } from './unidad-pg';

const plano = (fila: typeof stockMovements.$inferSelect) => aPlanoPg<MovimientoData>(fila);

/** Kardex sobre Postgres (`app.stock_movements`). Mismas consultas que `MovimientoMongoRepository`. */
@Injectable()
export class MovimientoPgRepository implements MovimientoRepository {
  constructor(private readonly pg: PostgresService) {}

  async registrar(
    lineas: NuevoMovimiento[],
    // `ordenado` no cambia nada aquí: un `insert` de varias filas es de todo o nada y conserva el orden dado.
    opciones: { unidad?: UnidadDeTrabajo; ordenado?: boolean } = {},
  ): Promise<MovimientoData[]> {
    if (lineas.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await conTx(this.pg, opciones.unidad, (tx) =>
      tx
        .insert(stockMovements)
        .values(
          lineas.map((l) => ({
            id: nuevoId(),
            businessId: empresa,
            type: l.type,
            productId: l.productId,
            sedeId: l.sedeId,
            lotId: l.lotId ?? null,
            delta: l.delta,
            balanceAfter: l.balanceAfter,
            unitCost: l.unitCost ?? null,
            reason: (recortar(l.reason) as string | undefined) ?? null,
            note: (recortar(l.note) as string | undefined) ?? null,
            transferGroupId: (recortar(l.transferGroupId) as string | undefined) ?? null,
            userId: l.userId,
            userEmail: (recortar(l.userEmail) as string | undefined) ?? null,
            // La hora de CADA línea (la de Mongoose al crear), no la de inicio de la transacción.
            createdAt: new Date(),
            updatedAt: new Date(),
          })),
        )
        .returning(),
    );
    return filas.map(plano);
  }

  async resumenDeMuestra(
    productoId: string,
    sedeId: string,
    unidad?: UnidadDeTrabajo,
  ): Promise<ResumenMuestra | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await conTx(this.pg, unidad, (tx) =>
      tx
        .select({
          n: sql<number>`count(*)::int`,
          sembrado: sql<string>`coalesce(sum(case when ${stockMovements.delta} > 0 then ${stockMovements.delta} else 0 end), 0)`,
          bajas: sql<number>`count(*) filter (where ${stockMovements.delta} < 0)::int`,
        })
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.businessId, empresa),
            eq(stockMovements.productId, productoId),
            eq(stockMovements.sedeId, sedeId),
            eq(stockMovements.type, 'sample'),
          ),
        ),
    );
    if (!fila || fila.n === 0) return null;
    return { sembrado: Number(fila.sembrado), bajas: fila.bajas };
  }

  async notasDeSalidasDeProduccion(loteId: string): Promise<(string | undefined)[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ note: stockMovements.note })
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.businessId, empresa),
            eq(stockMovements.lotId, loteId),
            eq(stockMovements.type, 'production_out'),
          ),
        ),
    );
    return filas.map((f) => f.note ?? undefined);
  }

  async tieneHistoriaReal(productoId: string): Promise<boolean> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: stockMovements.id })
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.businessId, empresa),
            eq(stockMovements.productId, productoId),
            notInArray(stockMovements.type, ['sample', 'sale', 'sale_void']),
          ),
        )
        .limit(1),
    );
    return filas.length > 0;
  }

  async listarPaginado(
    filtro: FiltroSede & { productoId?: string; type?: string },
    pagina: number,
    limite: number,
  ): Promise<{ total: number; rows: MovimientoData[] }> {
    const empresa = empresaParaConsulta();
    const donde = and(
      eq(stockMovements.businessId, empresa),
      condicionSede(stockMovements.sedeId, filtro),
      filtro.productoId ? eq(stockMovements.productId, filtro.productoId) : undefined,
      filtro.type ? eq(stockMovements.type, filtro.type as MovimientoData['type']) : undefined,
    );
    const [total, filas] = await this.pg.tenantTx(async (tx) => {
      const [cuenta] = await tx.select({ n: sql<number>`count(*)::int` }).from(stockMovements).where(donde);
      const rows = await tx
        .select()
        .from(stockMovements)
        .where(donde)
        .orderBy(desc(stockMovements.createdAt), desc(stockMovements.seq))
        .offset((pagina - 1) * limite)
        .limit(limite);
      return [cuenta?.n ?? 0, rows] as const;
    });
    return { total, rows: filas.map(plano) };
  }

  async listarMermas(
    filtro: FiltroSede & { desde?: Date; hasta?: Date; tope: number },
  ): Promise<MovimientoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(stockMovements)
        .where(
          and(
            eq(stockMovements.businessId, empresa),
            eq(stockMovements.type, 'waste'),
            condicionSede(stockMovements.sedeId, filtro),
            filtro.desde ? gte(stockMovements.createdAt, filtro.desde) : undefined,
            filtro.hasta ? lte(stockMovements.createdAt, filtro.hasta) : undefined,
          ),
        )
        .orderBy(desc(stockMovements.createdAt), desc(stockMovements.seq))
        .limit(filtro.tope),
    );
    return filas.map(plano);
  }

  async eliminarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<void> {
    if (!esIdValido(productoId)) return;
    const empresa = empresaParaConsulta();
    await conTx(this.pg, unidad, (tx) =>
      tx
        .delete(stockMovements)
        .where(and(eq(stockMovements.businessId, empresa), eq(stockMovements.productId, productoId))),
    );
  }
}
