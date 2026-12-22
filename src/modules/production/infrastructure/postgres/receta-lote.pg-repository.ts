import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  CambiosRecetaLote,
  NuevaRecetaLote,
  ProductoRef,
  RecetaLineaData,
  RecetaLoteData,
} from '../../domain/produccion';
import type { RecetaLoteRepository } from '../../domain/repositories/receta-lote.repository';
import { aPlanoPg, binario, limpiar } from '../../../finance/infrastructure/postgres/comun';
import { products as P } from '../../../inventory/infrastructure/postgres/inventory.schema';
import { bomRecipes as B } from './production.schema';

type Fila = typeof B.$inferSelect;

const plano = (fila: Fila): RecetaLoteData => aPlanoPg<RecetaLoteData>(fila);

/** Insumos de una receta de lote con el `note` recortado, como el `trim` de Mongoose. */
const lineas = (ls: { productId: string; qty: number; note?: string }[]) =>
  ls.map((l) => limpiar({ productId: l.productId, qty: l.qty, note: l.note }) as { productId: string; qty: number; note?: string });

/**
 * Recetas de lote sobre Postgres (`bom_recipes`; insumos en `jsonb`). `populate`
 * se resuelve con una segunda consulta a `products` (inventario ya tiene tablas
 * Postgres) dentro de la misma `tx`.
 */
@Injectable()
export class RecetaLotePgRepository implements RecetaLoteRepository {
  constructor(private readonly pg: PostgresService) {}

  /** Los ítems de inventario que piden las recetas, por id (solo los campos del `select` de Mongo). */
  private async productos(tx: TxPg, empresa: string, filas: Fila[]): Promise<Map<string, typeof P.$inferSelect>> {
    const ids = [...new Set(filas.flatMap((f) => [f.productId, ...f.lines.map((l) => l.productId)]))];
    if (ids.length === 0) return new Map();
    const ps = await tx
      .select()
      .from(P)
      .where(and(eq(P.businessId, empresa), inArray(P.id, ids)));
    return new Map(ps.map((p) => [p.id, p]));
  }

  private async conRefs(tx: TxPg, empresa: string, filas: Fila[]): Promise<RecetaLoteData[]> {
    const ps = await this.productos(tx, empresa, filas);
    const ref = (id: string, campos: readonly (keyof typeof P.$inferSelect)[]): ProductoRef | null => {
      const p = ps.get(id);
      if (!p) return null;
      const r: Record<string, unknown> = { _id: p.id };
      for (const c of campos) if (p[c] != null) r[c] = p[c];
      return r as unknown as ProductoRef;
    };
    return filas.map((f) => {
      const receta = plano(f);
      return {
        ...receta,
        productId: ref(f.productId, ['sku', 'name', 'unit', 'itemType', 'perishable', 'cost', 'active']) as ProductoRef,
        lines: f.lines.map((l) => ({
          ...l,
          productId: ref(l.productId, ['sku', 'name', 'unit', 'cost', 'active']) as ProductoRef,
        })) as RecetaLineaData[],
      };
    });
  }

  async listarConRefs(incluirInactivas: boolean): Promise<RecetaLoteData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(B)
        .where(and(eq(B.businessId, empresa), incluirInactivas ? undefined : eq(B.active, true)))
        .orderBy(asc(binario(B.name)), asc(B.id));
      return this.conRefs(tx, empresa, filas);
    });
  }

  async buscarConRefs(id: string): Promise<RecetaLoteData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx.select().from(B).where(and(eq(B.businessId, empresa), eq(B.id, id)));
      return (await this.conRefs(tx, empresa, filas))[0] ?? null;
    });
  }

  async buscarPorId(id: string): Promise<RecetaLoteData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) => tx.select().from(B).where(and(eq(B.businessId, empresa), eq(B.id, id))));
    return fila ? plano(fila) : null;
  }

  async buscarVigentePorProducto(productId: string): Promise<RecetaLoteData | null> {
    if (!esIdValido(productId)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(B)
        .where(and(eq(B.businessId, empresa), eq(B.productId, productId), eq(B.active, true))),
    );
    return fila ? plano(fila) : null;
  }

  async existeParaProducto(productId: string): Promise<boolean> {
    if (!esIdValido(productId)) return false;
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: sql<number>`1` })
        .from(B)
        .where(and(eq(B.businessId, empresa), eq(B.productId, productId)))
        .limit(1),
    );
    return filas.length > 0;
  }

  async crear(nueva: NuevaRecetaLote): Promise<RecetaLoteData> {
    const empresa = empresaParaConsulta();
    const { lines, ...resto } = nueva;
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(B)
        .values({ ...limpiar(resto), lines: lineas(lines), id: nuevoId(), businessId: empresa } as typeof B.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: CambiosRecetaLote): Promise<RecetaLoteData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const { lines, ...resto } = cambios;
    const set: Record<string, unknown> = limpiar(resto);
    if (lines) set.lines = lineas(lines);
    return this.pg.tenantTx(async (tx) => {
      if (Object.keys(set).length === 0) {
        const [f] = await tx.select().from(B).where(and(eq(B.businessId, empresa), eq(B.id, id)));
        return f ? plano(f) : null;
      }
      const [fila] = await tx
        .update(B)
        .set(set)
        .where(and(eq(B.businessId, empresa), eq(B.id, id)))
        .returning();
      return fila ? plano(fila) : null;
    });
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(B).where(and(eq(B.businessId, empresa), eq(B.id, id))));
  }
}
