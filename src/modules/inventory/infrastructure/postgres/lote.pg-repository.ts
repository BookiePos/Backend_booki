import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  EstadoVencimiento,
  FiltroSede,
  LoteData,
  NuevoLote,
  ResumenLotes,
} from '../../domain/existencias';
import type { LoteRepository } from '../../domain/repositories/lote.repository';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import { aPlanoPg, condicionSede, recortar } from './comun';
import { stockLots } from './inventory.schema';
import { conTx, esUnidadPg } from './unidad-pg';

const plano = (fila: typeof stockLots.$inferSelect) => aPlanoPg<LoteData>(fila);

/**
 * Orden de inserción: el «natural» de Mongo, del que depende el desempate de
 * FEFO (y con él el costo de venta). Es la columna identidad `seq`: `created_at`
 * empata dentro de una transacción y el id es aleatorio dentro del segundo.
 */
const POR_INSERCION = [asc(stockLots.seq)] as const;

/** Lotes sobre Postgres (`app.stock_lots`). Mismas consultas que `LoteMongoRepository`. */
@Injectable()
export class LotePgRepository implements LoteRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(datos: NuevoLote, unidad?: UnidadDeTrabajo): Promise<LoteData> {
    const empresa = empresaParaConsulta();
    const [fila] = await conTx(this.pg, unidad, (tx) =>
      tx
        .insert(stockLots)
        .values({
          id: nuevoId(),
          businessId: empresa,
          productId: datos.productId,
          sedeId: datos.sedeId,
          lotCode: String(recortar(datos.lotCode)),
          supplier: (recortar(datos.supplier) as string | undefined) ?? null,
          supplierId: datos.supplierId ?? null,
          expiresAt: datos.expiresAt ?? null,
          qty: datos.qty,
          initialQty: datos.initialQty,
          unitCost: datos.unitCost,
          receivedAt: datos.receivedAt,
        })
        .returning(),
    );
    return plano(fila!);
  }

  async buscarPorIds(ids: string[]): Promise<LoteData[]> {
    const validos = ids.filter(esIdValido);
    if (validos.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(stockLots)
        .where(and(eq(stockLots.businessId, empresa), inArray(stockLots.id, validos))),
    );
    return filas.map(plano);
  }

  async sumarAExistente(
    clave: { productoId: string; sedeId: string; lotCode: string; expiresAt: Date | null },
    qty: number,
    unidad?: UnidadDeTrabajo,
  ): Promise<LoteData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await conTx(this.pg, unidad, async (tx) => {
      // Como el `findOneAndUpdate` de Mongo: UN lote (el primero insertado) con esa clave.
      const [uno] = await tx
        .select({ id: stockLots.id })
        .from(stockLots)
        .where(
          and(
            eq(stockLots.businessId, empresa),
            eq(stockLots.productId, clave.productoId),
            eq(stockLots.sedeId, clave.sedeId),
            eq(stockLots.lotCode, clave.lotCode),
            clave.expiresAt === null ? isNull(stockLots.expiresAt) : eq(stockLots.expiresAt, clave.expiresAt),
          ),
        )
        .orderBy(...POR_INSERCION)
        .limit(1)
        .for('update');
      if (!uno) return [];
      return tx
        .update(stockLots)
        .set({ qty: sql`${stockLots.qty} + ${qty}`, initialQty: sql`${stockLots.initialQty} + ${qty}` })
        .where(and(eq(stockLots.businessId, empresa), eq(stockLots.id, uno.id)))
        .returning();
    });
    return fila ? plano(fila) : null;
  }

  async buscarDeProductoEnSede(
    id: string,
    productoId: string,
    sedeId: string,
    unidad?: UnidadDeTrabajo,
  ): Promise<LoteData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await conTx(this.pg, unidad, (tx) =>
      tx
        .select()
        .from(stockLots)
        .where(
          and(
            eq(stockLots.businessId, empresa),
            eq(stockLots.id, id),
            eq(stockLots.productId, productoId),
            eq(stockLots.sedeId, sedeId),
          ),
        ),
    );
    return fila ? plano(fila) : null;
  }

  async buscarPorCodigo(textoLiteral: string, sedeIds: readonly string[] | null, tope: number): Promise<LoteData[]> {
    // Texto LITERAL: se escapan `\`, `%` y `_` para que `ilike` no los tome como comodines.
    const literal = textoLiteral.replace(/[\\%_]/g, '\\$&');
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(stockLots)
        .where(
          and(
            eq(stockLots.businessId, empresa),
            sql`${stockLots.lotCode} ilike ${'%' + literal + '%'}`,
            sedeIds ? (sedeIds.length === 0 ? sql`false` : inArray(stockLots.sedeId, [...sedeIds])) : undefined,
          ),
        )
        .orderBy(desc(stockLots.receivedAt))
        .limit(tope),
    );
    return filas.map(plano);
  }

  async buscarDeProductoPorCodigo(productoId: string, lotCode: string): Promise<LoteData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(stockLots)
        .where(
          and(eq(stockLots.businessId, empresa), eq(stockLots.productId, productoId), eq(stockLots.lotCode, lotCode)),
        )
        .orderBy(...POR_INSERCION),
    );
    return filas.map(plano);
  }

  async listarAbiertos(productoId: string, sedeId: string, unidad?: UnidadDeTrabajo): Promise<LoteData[]> {
    const empresa = empresaParaConsulta();
    const filas = await conTx(this.pg, unidad, (tx) => {
      const consulta = tx
        .select()
        .from(stockLots)
        .where(
          and(
            eq(stockLots.businessId, empresa),
            eq(stockLots.productId, productoId),
            eq(stockLots.sedeId, sedeId),
            gt(stockLots.qty, 0),
          ),
        )
        .orderBy(...POR_INSERCION);
      // Dentro de una unidad de trabajo el consumo FEFO lee y luego fija la cantidad:
      // se bloquean las filas para que dos salidas a la vez no tomen del mismo lote.
      return esUnidadPg(unidad) ? consulta.for('update') : consulta;
    });
    return filas.map(plano);
  }

  async fijarCantidad(id: string, qty: number, unidad?: UnidadDeTrabajo): Promise<void> {
    const empresa = empresaParaConsulta();
    await conTx(this.pg, unidad, (tx) =>
      tx
        .update(stockLots)
        .set({ qty })
        .where(and(eq(stockLots.businessId, empresa), eq(stockLots.id, id))),
    );
  }

  async devolver(id: string, qty: number, unidad?: UnidadDeTrabajo): Promise<void> {
    const empresa = empresaParaConsulta();
    await conTx(this.pg, unidad, (tx) =>
      tx
        .update(stockLots)
        .set({ qty: sql`${stockLots.qty} + ${qty}` })
        .where(and(eq(stockLots.businessId, empresa), eq(stockLots.id, id))),
    );
  }

  async listarVigentes(filtro: FiltroSede & { productoId: string }): Promise<LoteData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(stockLots)
        .where(
          and(
            eq(stockLots.businessId, empresa),
            eq(stockLots.productId, filtro.productoId),
            gt(stockLots.qty, 0),
            condicionSede(stockLots.sedeId, filtro),
          ),
        )
        .orderBy(...POR_INSERCION),
    );
    return filas.map(plano);
  }

  async listarPorEstado(
    filtro: FiltroSede & {
      productoId?: string;
      estado?: EstadoVencimiento;
      ahora: Date;
      limite: Date;
      tope: number;
    },
  ): Promise<LoteData[]> {
    const empresa = empresaParaConsulta();
    const vencimiento =
      filtro.estado === 'expired'
        ? lt(stockLots.expiresAt, filtro.ahora)
        : filtro.estado === 'expiring'
          ? and(gte(stockLots.expiresAt, filtro.ahora), lte(stockLots.expiresAt, filtro.limite))
          : filtro.estado === 'ok'
            ? or(gt(stockLots.expiresAt, filtro.limite), isNull(stockLots.expiresAt))
            : undefined;
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(stockLots)
        .where(
          and(
            eq(stockLots.businessId, empresa),
            gt(stockLots.qty, 0),
            condicionSede(stockLots.sedeId, filtro),
            filtro.productoId && esIdValido(filtro.productoId) ? eq(stockLots.productId, filtro.productoId) : undefined,
            vencimiento,
          ),
        )
        .orderBy(...POR_INSERCION)
        .limit(filtro.tope),
    );
    return filas.map(plano);
  }

  async listarQueVencenAntesDe(filtro: FiltroSede & { limite: Date }): Promise<LoteData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(stockLots)
        .where(
          and(
            eq(stockLots.businessId, empresa),
            gt(stockLots.qty, 0),
            lte(stockLots.expiresAt, filtro.limite),
            condicionSede(stockLots.sedeId, filtro),
          ),
        )
        .orderBy(asc(stockLots.expiresAt), ...POR_INSERCION),
    );
    return filas.map(plano);
  }

  async resumenPorProductoYSede(filtro: FiltroSede): Promise<ResumenLotes[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({
          productId: stockLots.productId,
          sedeId: stockLots.sedeId,
          lotCount: sql<number>`count(*)::int`,
          nextExpiresAt: sql<Date | null>`min(${stockLots.expiresAt})`.mapWith(stockLots.expiresAt),
          value: sql<string>`sum(${stockLots.qty} * ${stockLots.unitCost})`,
        })
        .from(stockLots)
        .where(and(eq(stockLots.businessId, empresa), gt(stockLots.qty, 0), condicionSede(stockLots.sedeId, filtro)))
        .groupBy(stockLots.productId, stockLots.sedeId),
    );
    return filas.map((f) => ({
      productId: f.productId,
      sedeId: f.sedeId,
      lotCount: f.lotCount,
      nextExpiresAt: f.nextExpiresAt ?? null,
      value: Number(f.value),
    }));
  }

  async reasignarProducto(origenId: string, destinoId: string, unidad?: UnidadDeTrabajo): Promise<number> {
    const empresa = empresaParaConsulta();
    const movidos = await conTx(this.pg, unidad, (tx) =>
      tx
        .update(stockLots)
        .set({ productId: destinoId })
        .where(and(eq(stockLots.businessId, empresa), eq(stockLots.productId, origenId)))
        .returning({ id: stockLots.id }),
    );
    return movidos.length;
  }

  async eliminarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<void> {
    const empresa = empresaParaConsulta();
    await conTx(this.pg, unidad, (tx) =>
      tx.delete(stockLots).where(and(eq(stockLots.businessId, empresa), eq(stockLots.productId, productoId))),
    );
  }
}
