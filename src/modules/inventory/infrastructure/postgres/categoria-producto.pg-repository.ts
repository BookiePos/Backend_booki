import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { CategoriaProductoData } from '../../domain/producto';
import type { CategoriaProductoRepository } from '../../domain/repositories/categoria-producto.repository';
import { aPlanoPg, binario, recortar } from './comun';
import { productCategories } from './inventory.schema';

const plano = (fila: typeof productCategories.$inferSelect) => aPlanoPg<CategoriaProductoData>(fila);

/** Categorías de inventario sobre Postgres (`app.product_categories`). */
@Injectable()
export class CategoriaProductoPgRepository implements CategoriaProductoRepository {
  constructor(private readonly pg: PostgresService) {}

  async listarActivas(): Promise<CategoriaProductoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(productCategories)
        .where(and(eq(productCategories.businessId, empresa), eq(productCategories.active, true)))
        .orderBy(asc(binario(productCategories.name))),
    );
    return filas.map(plano);
  }

  async listarTodas(): Promise<CategoriaProductoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx.select().from(productCategories).where(eq(productCategories.businessId, empresa)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<CategoriaProductoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(productCategories)
        .where(and(eq(productCategories.businessId, empresa), eq(productCategories.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async buscarPorIds(ids: string[]): Promise<CategoriaProductoData[]> {
    const validos = ids.filter(esIdValido);
    if (validos.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(productCategories)
        .where(and(eq(productCategories.businessId, empresa), inArray(productCategories.id, validos))),
    );
    return filas.map(plano);
  }

  async buscarPorNombre(nombre: string, excluirId?: string): Promise<CategoriaProductoData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(productCategories)
        .where(
          and(
            eq(productCategories.businessId, empresa),
            eq(productCategories.name, nombre),
            excluirId ? ne(productCategories.id, excluirId) : undefined,
          ),
        )
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  async crear(nombre: string): Promise<CategoriaProductoData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(productCategories)
        .values({ id: nuevoId(), businessId: empresa, name: String(recortar(nombre)) })
        .returning(),
    );
    return plano(fila!);
  }

  async actualizar(
    id: string,
    cambios: { name?: string; active?: boolean },
  ): Promise<CategoriaProductoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(productCategories.businessId, empresa), eq(productCategories.id, id));
    const valores: Partial<typeof productCategories.$inferInsert> = {};
    if (cambios.name !== undefined) valores.name = String(recortar(cambios.name));
    if (cambios.active !== undefined) valores.active = cambios.active;
    const fila = await this.pg.tenantTx(async (tx) =>
      Object.keys(valores).length === 0
        ? (await tx.select().from(productCategories).where(donde))[0]
        : (await tx.update(productCategories).set(valores).where(donde).returning())[0],
    );
    return fila ? plano(fila) : null;
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .delete(productCategories)
        .where(and(eq(productCategories.businessId, empresa), eq(productCategories.id, id))),
    );
  }
}
