import { Injectable } from '@nestjs/common';
import { and, eq, inArray, notInArray, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import { catalogProductLines, catalogProducts } from '../../../catalog/infrastructure/postgres/catalog.schema';
import { invoiceScans, supplierItemAliases } from '../../../invoice-scan/infrastructure/postgres/invoice-scan.schema';
import { bomRecipes, productionOrders } from '../../../production/infrastructure/postgres/production.schema';
import { purchaseOrderLines, purchaseOrders } from '../../../purchasing/infrastructure/postgres/purchasing.schema';
import type { ReferenciasRepuntadas } from '../../domain/existencias';
import type { FusionProductosRepository } from '../../domain/repositories/fusion-productos.repository';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import { products } from './inventory.schema';
import { conTx } from './unidad-pg';

/** Estados en que un documento todavía va a mover inventario. */
const OPEN_PURCHASE_ORDERS = ['draft', 'sent', 'partial'] as const;
const OPEN_PRODUCTION_ORDERS = ['draft', 'in_progress'] as const;

/** `jsonb[]` de renglones `{ productId, … }`: ¿alguno apunta a `origen`? */
const contiene = (col: PgColumn, origen: string): SQL =>
  sql`exists (select 1 from jsonb_array_elements(${col}) as x(e) where x.e ->> 'productId' = ${origen})`;

/** El mismo arreglo con `productId` = `origen` cambiado a `destino`, en el mismo orden. */
const reescribir = (col: PgColumn, origen: string, destino: string): SQL =>
  sql`(select coalesce(jsonb_agg(case when y.e ->> 'productId' = ${origen} then jsonb_set(y.e, '{productId}', to_jsonb(${destino}::text)) else y.e end order by y.ord), '[]'::jsonb) from jsonb_array_elements(${col}) with ordinality as y(e, ord))`;

const unicos = (xs: (string | null)[]): string[] => [...new Set(xs.filter((x): x is string => !!x))];

/**
 * Referencias a un producto en las tablas de OTROS módulos (catálogo, recetas,
 * compras, producción, facturas, alias) sobre Postgres. Es lo que hace
 * `FusionProductosMongoRepository`, sobre las tablas de cada módulo y no sobre
 * sus repositorios (inyectarlos obligaría al inventario a importar módulos que ya
 * lo importan a él).
 *
 * Todo corre en UNA transacción de la empresa: la de la unidad de trabajo si
 * viene (la fusión completa), o una propia. Los bloqueos van en un orden fijo,
 * primero cada padre y luego sus hijas, y siempre las mismas tablas en el mismo
 * orden, así que dos fusiones (o una fusión y un guardado normal) no se
 * interbloquean:
 *
 *   products (por id) → catalog_products → catalog_product_lines → bom_recipes →
 *   purchase_orders → purchase_order_lines → production_orders → invoice_scans →
 *   supplier_item_aliases
 *
 * Con READ COMMITTED, un `update … where exists (otra tabla)` no vuelve a evaluar
 * esa subconsulta tras esperar un bloqueo. Por eso a cada padre se le leen los
 * candidatos sin bloquear, se BLOQUEAN por id volviendo a comprobar su estado
 * (`select … for update`), y solo entonces se actualizan sus hijas.
 *
 * Los renglones de recetas, órdenes de producción y decisiones de factura viven
 * en `jsonb`: se reescriben con SQL sobre el propio `jsonb`.
 *
 * Como en Mongo (colección cruda, sin Mongoose), no se toca `updated_at`.
 */
@Injectable()
export class FusionProductosPgRepository implements FusionProductosRepository {
  constructor(private readonly pg: PostgresService) {}

  repuntarReferencias(
    origenId: string,
    destinoId: string,
    unidad?: UnidadDeTrabajo,
  ): Promise<ReferenciasRepuntadas> {
    const empresa = empresaParaConsulta();
    return conTx(this.pg, unidad, (tx) => this.repuntar(tx, empresa, origenId, destinoId));
  }

  private async repuntar(tx: TxPg, empresa: string, src: string, dst: string): Promise<ReferenciasRepuntadas> {
    const out: ReferenciasRepuntadas = {
      catalog: 0,
      recipes: 0,
      purchaseOrders: 0,
      productionOrders: 0,
      scans: 0,
      aliases: 0,
    };

    // 0. Los productos primero, por id: el mismo orden que usa el resto del inventario.
    await tx
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.businessId, empresa), inArray(products.id, [src, dst])))
      .orderBy(products.id)
      .for('update');

    // 3. Catálogo del POS: vendibles hechos a mano que se abastecían del fusionado, y
    //    recetas y empaques que lo consumen (un documento cuenta una vez por receta/empaque).
    const conLineas = await tx
      .select({ id: catalogProductLines.catalogProductId })
      .from(catalogProductLines)
      .where(and(eq(catalogProductLines.businessId, empresa), eq(catalogProductLines.productId, src)));
    const candidatosCatalogo = unicos(conLineas.map((l) => l.id));
    const abastecidos = await tx
      .select({ id: catalogProducts.id })
      .from(catalogProducts)
      .where(and(eq(catalogProducts.businessId, empresa), eq(catalogProducts.inventoryProductId, src)));
    const idsCatalogo = unicos([...candidatosCatalogo, ...abastecidos.map((a) => a.id)]);
    if (idsCatalogo.length) {
      // Padres bloqueados por id (y vueltos a comprobar bajo el candado).
      await tx
        .select({ id: catalogProducts.id })
        .from(catalogProducts)
        .where(and(eq(catalogProducts.businessId, empresa), inArray(catalogProducts.id, idsCatalogo)))
        .orderBy(catalogProducts.id)
        .for('update');
      const manuales = await tx
        .update(catalogProducts)
        .set({ inventoryProductId: dst, updatedAt: sql`${catalogProducts.updatedAt}` })
        .where(
          and(
            eq(catalogProducts.businessId, empresa),
            inArray(catalogProducts.id, idsCatalogo),
            eq(catalogProducts.inventoryProductId, src),
            eq(catalogProducts.autoFromInventory, false),
          ),
        )
        .returning({ id: catalogProducts.id });
      out.catalog += manuales.length;
    }
    // Hijas: las líneas de receta y de empaque (por documento, una vez cada tipo).
    const lineas = await tx
      .update(catalogProductLines)
      .set({ productId: dst })
      .where(and(eq(catalogProductLines.businessId, empresa), eq(catalogProductLines.productId, src)))
      .returning({ padre: catalogProductLines.catalogProductId, tipo: catalogProductLines.kind });
    for (const tipo of ['recipe', 'packaging'] as const) {
      out.recipes += unicos(lineas.filter((l) => l.tipo === tipo).map((l) => l.padre)).length;
    }

    // 4. Recetas de lote: como insumo, y su propia receta si la tenía. Un terminado solo puede
    //    tener una receta; si el que se queda ya tiene la suya, la del fusionado se desactiva.
    const candidatasBom = await tx
      .select({ id: bomRecipes.id })
      .from(bomRecipes)
      .where(
        and(
          eq(bomRecipes.businessId, empresa),
          sql`(${bomRecipes.productId} in (${src}, ${dst}) or ${contiene(bomRecipes.lines, src)})`,
        ),
      );
    if (candidatasBom.length) {
      await tx
        .select({ id: bomRecipes.id })
        .from(bomRecipes)
        .where(and(eq(bomRecipes.businessId, empresa), inArray(bomRecipes.id, candidatasBom.map((c) => c.id))))
        .orderBy(bomRecipes.id)
        .for('update');
    }
    const comoInsumo = await tx
      .update(bomRecipes)
      .set({ lines: reescribir(bomRecipes.lines, src, dst) as never, updatedAt: sql`${bomRecipes.updatedAt}` })
      .where(and(eq(bomRecipes.businessId, empresa), contiene(bomRecipes.lines, src)))
      .returning({ id: bomRecipes.id });
    out.recipes += comoInsumo.length;
    const [propia] = await tx
      .select({ id: bomRecipes.id })
      .from(bomRecipes)
      .where(and(eq(bomRecipes.businessId, empresa), eq(bomRecipes.productId, src)));
    if (propia) {
      const [delDestino] = await tx
        .select({ id: bomRecipes.id })
        .from(bomRecipes)
        .where(and(eq(bomRecipes.businessId, empresa), eq(bomRecipes.productId, dst)));
      await tx
        .update(bomRecipes)
        .set(
          delDestino
            ? { active: false, updatedAt: sql`${bomRecipes.updatedAt}` }
            : { productId: dst, updatedAt: sql`${bomRecipes.updatedAt}` },
        )
        .where(and(eq(bomRecipes.businessId, empresa), eq(bomRecipes.id, propia.id)));
      out.recipes += 1;
    }

    // 5. Documentos que todavía van a mover inventario.
    //    Compras abiertas: padre bloqueado (con su estado vuelto a comprobar) y luego sus renglones.
    const comprasConLinea = await tx
      .select({ id: purchaseOrderLines.orderId })
      .from(purchaseOrderLines)
      .where(and(eq(purchaseOrderLines.businessId, empresa), eq(purchaseOrderLines.productId, src)));
    const idsCompras = unicos(comprasConLinea.map((l) => l.id));
    if (idsCompras.length) {
      const abiertas = await tx
        .select({ id: purchaseOrders.id })
        .from(purchaseOrders)
        .where(
          and(
            eq(purchaseOrders.businessId, empresa),
            inArray(purchaseOrders.id, idsCompras),
            inArray(purchaseOrders.status, [...OPEN_PURCHASE_ORDERS]),
          ),
        )
        .orderBy(purchaseOrders.id)
        .for('update');
      if (abiertas.length) {
        const movidas = await tx
          .update(purchaseOrderLines)
          .set({ productId: dst })
          .where(
            and(
              eq(purchaseOrderLines.businessId, empresa),
              inArray(purchaseOrderLines.orderId, abiertas.map((a) => a.id)),
              eq(purchaseOrderLines.productId, src),
            ),
          )
          .returning({ orden: purchaseOrderLines.orderId });
        out.purchaseOrders += unicos(movidas.map((m) => m.orden)).length;
      }
    }

    //    Órdenes de producción abiertas: el terminado y los insumos de sus renglones (`jsonb`).
    const candidatasProduccion = await tx
      .select({ id: productionOrders.id })
      .from(productionOrders)
      .where(
        and(
          eq(productionOrders.businessId, empresa),
          inArray(productionOrders.status, [...OPEN_PRODUCTION_ORDERS]),
          sql`(${productionOrders.productId} = ${src} or ${contiene(productionOrders.lines, src)})`,
        ),
      );
    if (candidatasProduccion.length) {
      const abiertas = await tx
        .select({ id: productionOrders.id })
        .from(productionOrders)
        .where(
          and(
            eq(productionOrders.businessId, empresa),
            inArray(productionOrders.id, candidatasProduccion.map((c) => c.id)),
            inArray(productionOrders.status, [...OPEN_PRODUCTION_ORDERS]),
          ),
        )
        .orderBy(productionOrders.id)
        .for('update');
      const ids = abiertas.map((a) => a.id);
      if (ids.length) {
        const terminados = await tx
          .update(productionOrders)
          .set({ productId: dst, updatedAt: sql`${productionOrders.updatedAt}` })
          .where(and(eq(productionOrders.businessId, empresa), inArray(productionOrders.id, ids), eq(productionOrders.productId, src)))
          .returning({ id: productionOrders.id });
        out.productionOrders += terminados.length;
        const renglones = await tx
          .update(productionOrders)
          .set({ lines: reescribir(productionOrders.lines, src, dst) as never, updatedAt: sql`${productionOrders.updatedAt}` })
          .where(and(eq(productionOrders.businessId, empresa), inArray(productionOrders.id, ids), contiene(productionOrders.lines, src)))
          .returning({ id: productionOrders.id });
        out.productionOrders += renglones.length;
      }
    }

    //    Facturas sin aplicar ni descartadas: las decisiones de sus renglones (`jsonb`).
    const candidatasFacturas = await tx
      .select({ id: invoiceScans.id })
      .from(invoiceScans)
      .where(
        and(
          eq(invoiceScans.businessId, empresa),
          notInArray(invoiceScans.status, ['applied', 'discarded']),
          contiene(invoiceScans.lineDecisions, src),
        ),
      );
    if (candidatasFacturas.length) {
      const abiertas = await tx
        .select({ id: invoiceScans.id })
        .from(invoiceScans)
        .where(
          and(
            eq(invoiceScans.businessId, empresa),
            inArray(invoiceScans.id, candidatasFacturas.map((c) => c.id)),
            notInArray(invoiceScans.status, ['applied', 'discarded']),
          ),
        )
        .orderBy(invoiceScans.id)
        .for('update');
      if (abiertas.length) {
        const movidas = await tx
          .update(invoiceScans)
          .set({
            lineDecisions: reescribir(invoiceScans.lineDecisions, src, dst) as never,
            updatedAt: sql`${invoiceScans.updatedAt}`,
          })
          .where(
            and(
              eq(invoiceScans.businessId, empresa),
              inArray(invoiceScans.id, abiertas.map((a) => a.id)),
              contiene(invoiceScans.lineDecisions, src),
            ),
          )
          .returning({ id: invoiceScans.id });
        out.scans += movidas.length;
      }
    }

    // 6. Cómo lo llaman los proveedores: la próxima factura se empareja sola con el que se queda.
    const alias = await tx
      .update(supplierItemAliases)
      .set({ productId: dst, updatedAt: sql`${supplierItemAliases.updatedAt}` })
      .where(and(eq(supplierItemAliases.businessId, empresa), eq(supplierItemAliases.productId, src)))
      .returning({ id: supplierItemAliases.id });
    out.aliases += alias.length;
    return out;
  }
}
