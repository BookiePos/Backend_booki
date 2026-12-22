import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, binario, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import { productCategories as CAT, products as PROD } from '../../../inventory/infrastructure/postgres/inventory.schema';
import type {
  CambiosProductoVendible,
  LineaRecetaNueva,
  NuevoProductoVendible,
  ProductoVendibleData,
} from '../../domain/producto-vendible';
import type { ProductoVendibleRepository } from '../../domain/repositories/producto-vendible.repository';
import { catalogProductLines as LN, catalogProducts as P } from './catalog.schema';

type FilaProducto = typeof P.$inferSelect;
type Tipo = 'recipe' | 'packaging';
type Plano = Record<string, unknown>;

/** Cómo salen las referencias: como `populate` de Mongo (resueltas) o como ids. */
interface Resolver {
  categoria?: boolean;
  /** Campos del ítem de inventario vinculado. */
  inventario?: 'basico' | 'pos';
  lineas?: boolean;
}

const sinNulos = (o: Plano): Plano => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));

/** Ítem de inventario resuelto como lo pedía `populate({ select: 'name sku unit' })`. */
const refBasica = (f: typeof PROD.$inferSelect): Plano => sinNulos({ _id: f.id, name: f.name, sku: f.sku, unit: f.unit });

/** Carga y resuelve lo que `populate` resolvía, en la misma `tx` y filtrando por empresa. */
async function resolverRefs(tx: TxPg, empresa: string, filas: FilaProducto[], lineas: (typeof LN.$inferSelect)[], r: Resolver) {
  const idsCat = new Set<string>();
  const idsInv = new Set<string>();
  for (const f of filas) {
    if (r.categoria && f.categoryId) idsCat.add(f.categoryId);
    if (r.inventario && f.inventoryProductId) idsInv.add(f.inventoryProductId);
  }
  if (r.lineas) for (const l of lineas) idsInv.add(l.productId);

  const cats = new Map<string, Plano>();
  if (idsCat.size > 0) {
    const cs = await tx
      .select({ id: CAT.id, name: CAT.name })
      .from(CAT)
      .where(and(eq(CAT.businessId, empresa), inArray(CAT.id, [...idsCat])));
    for (const c of cs) cats.set(c.id, { _id: c.id, name: c.name });
  }

  const inv = new Map<string, typeof PROD.$inferSelect>();
  if (idsInv.size > 0) {
    const ps = await tx
      .select()
      .from(PROD)
      .where(and(eq(PROD.businessId, empresa), inArray(PROD.id, [...idsInv])));
    for (const p of ps) inv.set(p.id, p);
  }

  // Segundo nivel del POS: el padre que agrupa las variantes (`variantOf`).
  const padres = new Map<string, typeof PROD.$inferSelect>();
  if (r.inventario === 'pos') {
    const idsPadre = [...inv.values()].map((p) => p.variantOf).filter((v): v is string => !!v);
    const faltan = idsPadre.filter((id) => !inv.has(id));
    for (const id of idsPadre) if (inv.has(id)) padres.set(id, inv.get(id)!);
    if (faltan.length > 0) {
      const ps = await tx
        .select()
        .from(PROD)
        .where(and(eq(PROD.businessId, empresa), inArray(PROD.id, faltan)));
      for (const p of ps) padres.set(p.id, p);
    }
  }

  const itemPos = (p: typeof PROD.$inferSelect): Plano => {
    const padre = p.variantOf ? padres.get(p.variantOf) : undefined;
    const base = sinNulos({ _id: p.id, sku: p.sku, barcode: p.barcode, variantAttrs: p.variantAttrs });
    if (!p.variantOf) return base;
    // Sin padre en la base (borrado): `populate` deja `null` (el `sinNulos` no debe quitarlo).
    return {
      ...base,
      variantOf: padre
        ? sinNulos({ _id: padre.id, name: padre.name, sku: padre.sku, variantAxes: padre.variantAxes })
        : null,
    };
  };

  return {
    categoria: (id: string | null) => (id ? (cats.get(id) ?? null) : undefined),
    inventario: (id: string | null) => {
      if (!id) return undefined;
      const p = inv.get(id);
      if (!p) return null;
      return r.inventario === 'pos' ? itemPos(p) : refBasica(p);
    },
    linea: (id: string) => {
      const p = inv.get(id);
      return p ? refBasica(p) : null;
    },
  };
}

/**
 * Productos vendibles sobre Postgres: `app.catalog_products` y su hija
 * `app.catalog_product_lines` (receta y empaque; ver `catalog.schema.ts`).
 * `populate` de Mongo se resuelve con consultas a las tablas de inventario
 * (`products`, `product_categories`) dentro de la misma `tx`.
 */
@Injectable()
export class ProductoVendiblePgRepository implements ProductoVendibleRepository {
  constructor(private readonly pg: PostgresService) {}

  /** Arma los vendibles (con su receta y empaque) a partir de las filas, en la misma `tx`. */
  private async armar(tx: TxPg, empresa: string, filas: FilaProducto[], r: Resolver = {}): Promise<ProductoVendibleData[]> {
    if (filas.length === 0) return [];
    const lineas = await tx
      .select()
      .from(LN)
      .where(
        and(
          eq(LN.businessId, empresa),
          inArray(
            LN.catalogProductId,
            filas.map((f) => f.id),
          ),
        ),
      )
      .orderBy(asc(LN.position));
    const res = await resolverRefs(tx, empresa, filas, lineas, r);
    const de = (id: string, tipo: Tipo) =>
      lineas
        .filter((l) => l.catalogProductId === id && l.kind === tipo)
        .map((l) => ({ productId: r.lineas ? res.linea(l.productId) : l.productId, qty: l.qty }));
    return filas.map((f) => {
      const o = aPlanoPg<Plano>(f);
      if (r.categoria && f.categoryId) o.categoryId = res.categoria(f.categoryId);
      if (r.inventario && f.inventoryProductId) o.inventoryProductId = res.inventario(f.inventoryProductId);
      o.recipe = de(f.id, 'recipe');
      o.packaging = de(f.id, 'packaging');
      return o as unknown as ProductoVendibleData;
    });
  }

  private leer(tx: TxPg, empresa: string, donde?: SQL) {
    return tx
      .select()
      .from(P)
      .where(and(eq(P.businessId, empresa), donde))
      .orderBy(asc(binario(P.name)), asc(P.seq));
  }

  async listarConRefs(incluirInactivos: boolean): Promise<ProductoVendibleData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) =>
      this.armar(tx, empresa, await this.leer(tx, empresa, incluirInactivos ? undefined : eq(P.active, true)), {
        categoria: true,
        inventario: 'basico',
        lineas: true,
      }),
    );
  }

  async buscarConRefs(id: string): Promise<ProductoVendibleData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(
      async (tx) =>
        (
          await this.armar(tx, empresa, await this.leer(tx, empresa, eq(P.id, id)), {
            categoria: true,
            inventario: 'basico',
            lineas: true,
          })
        )[0] ?? null,
    );
  }

  async buscarPorId(id: string): Promise<ProductoVendibleData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => (await this.armar(tx, empresa, await this.leer(tx, empresa, eq(P.id, id))))[0] ?? null);
  }

  async buscarPorSku(sku: string, excluirId?: string): Promise<ProductoVendibleData | null> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(
      async (tx) =>
        (
          await this.armar(
            tx,
            empresa,
            await this.leer(tx, empresa, and(eq(P.sku, sku), excluirId ? ne(P.id, excluirId) : undefined)),
          )
        )[0] ?? null,
    );
  }

  async contarPorSku(patron: RegExp): Promise<number> {
    return this.contarSku(patron, true);
  }

  async contarSkuAjenos(patron: RegExp): Promise<number> {
    return this.contarSku(patron, false);
  }

  /** `~` / `!~` (y `~*` / `!~*`): la expresión regular POSIX de Postgres entiende `^`, `$`, `|`, `\d` como la de JS. */
  private async contarSku(patron: RegExp, coincide: boolean): Promise<number> {
    const empresa = empresaParaConsulta();
    const op = `${coincide ? '' : '!'}~${patron.ignoreCase ? '*' : ''}`;
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(P)
        .where(and(eq(P.businessId, empresa), sql`${P.sku} ${sql.raw(op)} ${patron.source}`)),
    );
    return fila?.n ?? 0;
  }

  async listarVendibles(): Promise<ProductoVendibleData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) =>
      this.armar(tx, empresa, await this.leer(tx, empresa, and(eq(P.active, true), sql`${P.salePrice} > 0`)), {
        categoria: true,
        inventario: 'pos',
      }),
    );
  }

  async contarPorIds(ids: readonly string[]): Promise<number> {
    const validos = ids.filter(esIdValido);
    if (validos.length === 0) return 0;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(P)
        .where(and(eq(P.businessId, empresa), inArray(P.id, validos))),
    );
    return fila?.n ?? 0;
  }

  async listarActivosResumen(): Promise<{ id: string; name: string; salePrice: number }[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx((tx) =>
      tx
        .select({ id: P.id, name: P.name, salePrice: P.salePrice })
        .from(P)
        .where(and(eq(P.businessId, empresa), eq(P.active, true)))
        .orderBy(asc(binario(P.name)), asc(P.seq)),
    );
  }

  /** Solo `{ id, _id, packaging }`, como el `select('packaging')` de Mongo. */
  private async soloEmpaque(tx: TxPg, empresa: string, filas: FilaProducto[], resolver: boolean): Promise<ProductoVendibleData[]> {
    if (filas.length === 0) return [];
    const lineas = await tx
      .select()
      .from(LN)
      .where(
        and(
          eq(LN.businessId, empresa),
          eq(LN.kind, 'packaging'),
          inArray(
            LN.catalogProductId,
            filas.map((f) => f.id),
          ),
        ),
      )
      .orderBy(asc(LN.position));
    const res = await resolverRefs(tx, empresa, filas, lineas, { lineas: resolver });
    return filas.map(
      (f) =>
        ({
          id: f.id,
          _id: f.id,
          packaging: lineas
            .filter((l) => l.catalogProductId === f.id)
            .map((l) => ({ productId: resolver ? res.linea(l.productId) : l.productId, qty: l.qty })),
        }) as unknown as ProductoVendibleData,
    );
  }

  async listarEmpaques(ids: readonly string[]): Promise<ProductoVendibleData[]> {
    const validos = ids.filter(esIdValido);
    if (validos.length === 0) return [];
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(P)
        .where(and(eq(P.businessId, empresa), inArray(P.id, validos)))
        .orderBy(asc(P.seq));
      return this.soloEmpaque(tx, empresa, filas, true);
    });
  }

  async listarConEmpaque(): Promise<ProductoVendibleData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(P)
        .where(
          and(
            eq(P.businessId, empresa),
            sql`exists (select 1 from ${LN} where ${LN.businessId} = ${empresa} and ${LN.catalogProductId} = ${P.id} and ${LN.kind} = 'packaging')`,
          ),
        )
        .orderBy(asc(P.seq));
      return this.soloEmpaque(tx, empresa, filas, false);
    });
  }

  async listarPorInventario(productoIds: readonly string[]): Promise<ProductoVendibleData[]> {
    const validos = productoIds.filter(esIdValido);
    if (validos.length === 0) return [];
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(P)
        .where(and(eq(P.businessId, empresa), eq(P.sourceType, 'inventory'), inArray(P.inventoryProductId, validos)))
        .orderBy(asc(P.seq));
      return this.armar(tx, empresa, filas);
    });
  }

  async buscarAutomaticoDeInventario(productoId: string): Promise<ProductoVendibleData | null> {
    if (!esIdValido(productoId)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(P)
        .where(and(eq(P.businessId, empresa), eq(P.inventoryProductId, productoId), eq(P.autoFromInventory, true)))
        .orderBy(asc(P.seq))
        .limit(1);
      return (await this.armar(tx, empresa, filas))[0] ?? null;
    });
  }

  async buscarManualDeInventarioOSku(productoId: string, sku: string): Promise<ProductoVendibleData | null> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(P)
        .where(
          and(
            eq(P.businessId, empresa),
            eq(P.autoFromInventory, false),
            or(eq(P.inventoryProductId, productoId), eq(P.sku, sku)),
          ),
        )
        .orderBy(asc(P.seq))
        .limit(1);
      return (await this.armar(tx, empresa, filas))[0] ?? null;
    });
  }

  async crear(nuevo: NuevoProductoVendible): Promise<ProductoVendibleData> {
    const empresa = empresaParaConsulta();
    const { recipe, packaging, ...resto } = nuevo;
    const valores = aColumnas(resto);
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .insert(P)
        .values({ ...valores, id: nuevoId(), businessId: empresa } as typeof P.$inferInsert)
        .returning();
      await this.escribirLineas(tx, empresa, fila!.id, 'recipe', recipe ?? []);
      await this.escribirLineas(tx, empresa, fila!.id, 'packaging', packaging ?? []);
      return (await this.armar(tx, empresa, [fila!]))[0]!;
    });
  }

  async actualizar(id: string, cambios: CambiosProductoVendible): Promise<ProductoVendibleData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const { recipe, packaging, ...resto } = cambios;
    const valores = aColumnas(resto);
    return this.pg.tenantTx(async (tx) => {
      const donde = and(eq(P.businessId, empresa), eq(P.id, id));
      // Bloquea la fila: dos `actualizar` a la vez reemplazan receta y empaque
      // uno tras otro, y no se mezclan las líneas de uno con las del otro.
      const [actual] = await tx.select({ id: P.id }).from(P).where(donde).for('update');
      if (!actual) return null;
      if (recipe !== undefined) await this.escribirLineas(tx, empresa, id, 'recipe', recipe, true);
      if (packaging !== undefined) await this.escribirLineas(tx, empresa, id, 'packaging', packaging, true);
      // Cambiar solo la receta o el empaque también cuenta como modificar el vendible.
      if (Object.keys(valores).length > 0 || recipe !== undefined || packaging !== undefined) {
        await tx
          .update(P)
          .set({ ...valores, updatedAt: new Date() })
          .where(donde);
      }
      return (await this.armar(tx, empresa, await tx.select().from(P).where(donde)))[0] ?? null;
    });
  }

  /** Reemplaza (o escribe por primera vez) las líneas de un tipo, en el orden del arreglo. */
  private async escribirLineas(
    tx: TxPg,
    empresa: string,
    productoId: string,
    tipo: Tipo,
    lineas: LineaRecetaNueva[],
    reemplazar = false,
  ): Promise<void> {
    if (reemplazar) {
      await tx
        .delete(LN)
        .where(and(eq(LN.businessId, empresa), eq(LN.catalogProductId, productoId), eq(LN.kind, tipo)));
    }
    if (lineas.length === 0) return;
    await tx.insert(LN).values(
      lineas.map((l, posicion) => ({
        id: nuevoId(),
        businessId: empresa,
        catalogProductId: productoId,
        kind: tipo,
        position: posicion,
        productId: l.productId,
        qty: l.qty,
      })),
    );
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx(async (tx) => {
      await tx.delete(LN).where(and(eq(LN.businessId, empresa), eq(LN.catalogProductId, id)));
      await tx.delete(P).where(and(eq(P.businessId, empresa), eq(P.id, id)));
    });
  }

  async eliminarAutomaticosDeInventario(productoId: string): Promise<void> {
    if (!esIdValido(productoId)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx(async (tx) => {
      const borrados = await tx
        .delete(P)
        .where(and(eq(P.businessId, empresa), eq(P.inventoryProductId, productoId), eq(P.autoFromInventory, true)))
        .returning({ id: P.id });
      if (borrados.length === 0) return;
      await tx.delete(LN).where(
        and(
          eq(LN.businessId, empresa),
          inArray(
            LN.catalogProductId,
            borrados.map((b) => b.id),
          ),
        ),
      );
    });
  }
}

/** Campos de dominio → columnas: `trim` y `uppercase` del SKU de Mongoose; `null` quita el campo. */
function aColumnas(campos: Plano): Partial<typeof P.$inferInsert> {
  const v = limpiar(campos) as Plano;
  if (typeof v.sku === 'string') v.sku = v.sku.toUpperCase();
  for (const k of ['id', '_id', 'createdAt', 'updatedAt', 'businessId']) delete v[k];
  return v as Partial<typeof P.$inferInsert>;
}
