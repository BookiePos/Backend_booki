import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { CambiosProducto, NuevoProducto, ProductoData } from '../../domain/producto';
import type { ProductoRepository } from '../../domain/repositories/producto.repository';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import { aPlanoPg, binario, recortar } from './comun';
import { products } from './inventory.schema';
import { conTx } from './unidad-pg';

type FilaProducto = typeof products.$inferSelect;

const plano = (fila: FilaProducto) => aPlanoPg<ProductoData>(fila);

/** Campos de texto que Mongoose recortaba (`trim: true`) al guardar. */
const CAMPOS_TRIM = [
  'sku',
  'name',
  'brand',
  'supplier',
  'description',
  'unit',
  'purchaseUnit',
  'barcode',
  'imageUrl',
  'imagePathname',
] as const;

/** Campos del producto que no son columna propia ni se escriben desde fuera. */
const NO_ESCRIBIBLES = new Set(['id', '_id', 'createdAt', 'updatedAt', 'businessId']);

/**
 * Campos de dominio → columnas: lo que hacían los setters del esquema (`trim`,
 * `uppercase` del SKU). `undefined` quita el campo (`null`), como `set(campo, undefined)`.
 */
function aColumnas(campos: Record<string, unknown>): Partial<typeof products.$inferInsert> {
  const cols: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(campos)) {
    if (NO_ESCRIBIBLES.has(k) || !(k in products)) continue;
    let valor: unknown = v === undefined ? null : v;
    if ((CAMPOS_TRIM as readonly string[]).includes(k)) valor = recortar(valor);
    if (k === 'sku' && typeof valor === 'string') valor = valor.toUpperCase();
    cols[k] = valor;
  }
  // Columnas con valor por defecto que no admiten null: «quitar» el campo es volver al defecto.
  const defectos: Record<string, unknown> = {
    itemType: 'product',
    isPackaging: false,
    unit: 'und',
    perishable: false,
    trackLots: false,
    minStock: 0,
    cost: 0,
    active: true,
  };
  for (const [k, d] of Object.entries(defectos)) if (k in cols && cols[k] === null) cols[k] = d;
  return cols as Partial<typeof products.$inferInsert>;
}

/** Fichas de inventario sobre Postgres (`app.products`). Mismas consultas que `ProductoMongoRepository`. */
@Injectable()
export class ProductoPgRepository implements ProductoRepository {
  constructor(private readonly pg: PostgresService) {}

  async listar(filtro: { incluirInactivos: boolean; esEmpaque?: boolean }): Promise<ProductoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(products)
        .where(
          and(
            eq(products.businessId, empresa),
            filtro.incluirInactivos ? undefined : eq(products.active, true),
            // `false` = todo lo que no es empaque; la columna no admite nulos, así que equivale al `$ne: true`.
            filtro.esEmpaque === undefined ? undefined : eq(products.isPackaging, filtro.esEmpaque),
          ),
        )
        .orderBy(asc(binario(products.name))),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<ProductoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(products)
        .where(and(eq(products.businessId, empresa), eq(products.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async buscarPorIds(ids: string[]): Promise<ProductoData[]> {
    const validos = ids.filter(esIdValido);
    if (validos.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(products)
        .where(and(eq(products.businessId, empresa), inArray(products.id, validos))),
    );
    return filas.map(plano);
  }

  async buscarPorSkus(skus: string[]): Promise<ProductoData[]> {
    if (skus.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(products)
        .where(and(eq(products.businessId, empresa), inArray(products.sku, skus))),
    );
    return filas.map(plano);
  }

  async contarSkuAjenos(patron: RegExp): Promise<number> {
    const empresa = empresaParaConsulta();
    // `!~` / `!~*`: la expresión regular POSIX de Postgres entiende `^`, `$`, `|`, `\d` como la de JS.
    const noCoincide = patron.ignoreCase
      ? sql`${products.sku} !~* ${patron.source}`
      : sql`${products.sku} !~ ${patron.source}`;
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(products)
        .where(and(eq(products.businessId, empresa), noCoincide)),
    );
    return fila?.n ?? 0;
  }

  async buscarPorSku(sku: string): Promise<ProductoData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(products)
        .where(and(eq(products.businessId, empresa), eq(products.sku, sku)))
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  async buscarChoqueDeSku(skus: string[], excluirId?: string): Promise<ProductoData | null> {
    if (skus.length === 0) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(products)
        .where(
          and(
            eq(products.businessId, empresa),
            inArray(products.sku, skus),
            excluirId ? ne(products.id, excluirId) : undefined,
          ),
        )
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  async listarActivasNoFusionadas(excluirId: string): Promise<ProductoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(products)
        .where(
          and(
            eq(products.businessId, empresa),
            ne(products.id, excluirId),
            eq(products.active, true),
            isNull(products.mergedInto),
          ),
        ),
    );
    return filas.map(plano);
  }

  async crear(datos: NuevoProducto): Promise<ProductoData> {
    const empresa = empresaParaConsulta();
    // Las claves ausentes o `undefined` toman el defecto de la columna.
    const conValor = Object.fromEntries(Object.entries(datos).filter(([, v]) => v !== undefined));
    const columnas = aColumnas(conValor) as typeof products.$inferInsert;
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(products)
        .values({ ...columnas, id: nuevoId(), businessId: empresa })
        .returning(),
    );
    return plano(fila!);
  }

  async actualizar(
    id: string,
    cambios: CambiosProducto,
    unidad?: UnidadDeTrabajo,
  ): Promise<ProductoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(products.businessId, empresa), eq(products.id, id));
    const valores = aColumnas(cambios as Record<string, unknown>);
    const fila = await conTx(this.pg, unidad, async (tx) => {
      // Sin cambios, `update` no tiene nada que escribir: se devuelve la ficha tal cual.
      if (Object.keys(valores).length === 0) return (await tx.select().from(products).where(donde))[0];
      return (await tx.update(products).set(valores).where(donde).returning())[0];
    });
    return fila ? plano(fila) : null;
  }

  async contarConCategoria(categoriaId: string): Promise<number> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(products)
        .where(and(eq(products.businessId, empresa), eq(products.categoryId, categoriaId))),
    );
    return fila?.n ?? 0;
  }

  async marcarComoEmpaque(ids: string[]): Promise<number> {
    const validos = ids.filter(esIdValido);
    if (validos.length === 0) return 0;
    const empresa = empresaParaConsulta();
    const cambiadas = await this.pg.tenantTx((tx) =>
      tx
        .update(products)
        .set({ isPackaging: true })
        .where(and(eq(products.businessId, empresa), inArray(products.id, validos), eq(products.isPackaging, false)))
        .returning({ id: products.id }),
    );
    return cambiadas.length;
  }

  async eliminar(id: string, unidad?: UnidadDeTrabajo): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await conTx(this.pg, unidad, (tx) =>
      tx.delete(products).where(and(eq(products.businessId, empresa), eq(products.id, id))),
    );
  }

  async marcarFusionado(id: string, destinoId: string, unidad?: UnidadDeTrabajo): Promise<void> {
    const empresa = empresaParaConsulta();
    await conTx(this.pg, unidad, (tx) =>
      tx
        .update(products)
        .set({ active: false, mergedInto: destinoId, mergedAt: new Date() })
        .where(and(eq(products.businessId, empresa), eq(products.id, id))),
    );
  }

  async fijarCampos(id: string, campos: CambiosProducto, unidad?: UnidadDeTrabajo): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    const valores = aColumnas(campos as Record<string, unknown>);
    if (Object.keys(valores).length === 0) return;
    await conTx(this.pg, unidad, (tx) =>
      tx
        .update(products)
        .set(valores)
        .where(and(eq(products.businessId, empresa), eq(products.id, id))),
    );
  }
}
