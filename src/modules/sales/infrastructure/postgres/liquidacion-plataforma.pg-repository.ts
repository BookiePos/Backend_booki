import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { LiquidacionPlataformaData } from '../../domain/liquidacion-plataforma';
import type { PlatformCode } from '../../domain/platform-orders';
import type {
  LiquidacionPlataformaRepository,
  NuevaLiquidacionPlataforma,
  TotalLiquidadoPorPlataforma,
} from '../../domain/repositories/liquidacion-plataforma.repository';
import { aPlanoPg } from './comun';
import { platformSettlements as L } from './sales.schema';

const plano = (fila: typeof L.$inferSelect): LiquidacionPlataformaData => aPlanoPg<LiquidacionPlataformaData>(fila);

/** Liquidaciones de plataforma sobre Postgres. Las consultas son las de `PlatformSettlementsService`. */
@Injectable()
export class LiquidacionPlataformaPgRepository implements LiquidacionPlataformaRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(datos: NuevaLiquidacionPlataforma): Promise<LiquidacionPlataformaData> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .insert(L)
        .values({
          id: nuevoId(),
          businessId: empresa,
          platform: datos.platform,
          sedeId: datos.sedeId,
          saleIds: [...(datos.saleIds ?? [])],
          gross: datos.gross,
          received: datos.received,
          commission: datos.commission,
          commissionIva: datos.commissionIva ?? 0,
          retefuente: datos.retefuente ?? 0,
          reteIca: datos.reteIca ?? 0,
          reteIva: datos.reteIva ?? 0,
          ajustePrecio: datos.ajustePrecio ?? 0,
          ivaDescontable: datos.ivaDescontable ?? false,
          date: datos.date,
          note: datos.note?.trim() ?? null,
          status: 'active',
          createdByEmail: datos.createdByEmail ?? null,
        })
        .returning();
      return plano(fila!);
    });
  }

  async buscarPorId(id: string): Promise<LiquidacionPlataformaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(L)
        .where(and(eq(L.businessId, empresa), eq(L.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async listar(filtro: { sedeId: string; platform?: PlatformCode }): Promise<LiquidacionPlataformaData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(L)
        .where(
          and(
            eq(L.businessId, empresa),
            eq(L.sedeId, filtro.sedeId),
            filtro.platform ? eq(L.platform, filtro.platform) : undefined,
          ),
        )
        .orderBy(desc(L.date), desc(L.createdAt), desc(L.seq))
        .limit(100),
    );
    return filas.map(plano);
  }

  async tomarParaAnular(id: string, porEmail: string, en: Date): Promise<LiquidacionPlataformaData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .update(L)
        .set({ status: 'voiding', voidedByEmail: porEmail, voidedAt: en })
        .where(and(eq(L.businessId, empresa), eq(L.id, id), inArray(L.status, ['active', 'voiding'])))
        .returning(),
    );
    return fila ? plano(fila) : null;
  }

  async marcarAnulando(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(L)
        .set({ status: 'voiding' })
        .where(and(eq(L.businessId, empresa), eq(L.id, id))),
    );
  }

  async marcarAnulada(id: string): Promise<LiquidacionPlataformaData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .update(L)
        .set({ status: 'void' })
        .where(and(eq(L.businessId, empresa), eq(L.id, id)))
        .returning(),
    );
    return fila ? plano(fila) : null;
  }

  async eliminar(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(L).where(and(eq(L.businessId, empresa), eq(L.id, id))));
  }

  async totalesPorPlataforma(
    sedeId: string,
    rango: { desde?: string; hasta?: string },
  ): Promise<TotalLiquidadoPorPlataforma[]> {
    const empresa = empresaParaConsulta();
    const condiciones: (SQL | undefined)[] = [
      eq(L.businessId, empresa),
      eq(L.sedeId, sedeId),
      eq(L.status, 'active'),
      rango.desde ? gte(L.date, rango.desde) : undefined,
      rango.hasta ? lte(L.date, rango.hasta) : undefined,
    ];
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({
          platform: L.platform,
          settlements: sql<string>`count(*)`,
          received: sql<string>`coalesce(sum(${L.received}), 0)`,
          commission: sql<string>`coalesce(sum(${L.commission}), 0)`,
          commissionIva: sql<string>`coalesce(sum(${L.commissionIva}), 0)`,
          retenciones: sql<string>`coalesce(sum(${L.retefuente} + ${L.reteIca} + ${L.reteIva}), 0)`,
          ajustePrecio: sql<string>`coalesce(sum(${L.ajustePrecio}), 0)`,
        })
        .from(L)
        .where(and(...condiciones))
        .groupBy(L.platform)
        .orderBy(L.platform),
    );
    return filas.map((f) => ({
      platform: f.platform as PlatformCode,
      settlements: Number(f.settlements),
      received: Number(f.received),
      commission: Number(f.commission),
      commissionIva: Number(f.commissionIva),
      retenciones: Number(f.retenciones),
      ajustePrecio: Number(f.ajustePrecio),
    }));
  }
}
