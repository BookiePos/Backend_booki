import { Injectable } from '@nestjs/common';
import { TenantModelRegistry } from '../../../../shared/tenancy/tenant-model.registry';
import type { FusionProductosRepository } from '../../domain/repositories/fusion-productos.repository';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import type { ReferenciasRepuntadas } from '../../domain/existencias';
import { oid } from './plano';
import { sesionDe } from './sesion';

/** Estados en que un documento todavía va a mover inventario. */
const OPEN_PURCHASE_ORDERS = ['draft', 'sent', 'partial'];
const OPEN_PRODUCTION_ORDERS = ['draft', 'in_progress'];

/**
 * Las colecciones de otros módulos se tocan con la conexión de la empresa y no
 * con sus modelos: inyectarlos aquí obligaría al inventario a importar compras,
 * producción, catálogo y facturas, que ya lo importan a él.
 */
@Injectable()
export class FusionProductosMongoRepository implements FusionProductosRepository {
  constructor(private readonly tenant: TenantModelRegistry) {}

  async repuntarReferencias(
    origenId: string,
    destinoId: string,
    unidad?: UnidadDeTrabajo,
  ): Promise<ReferenciasRepuntadas> {
    const session = sesionDe(unidad);
    const src = oid(origenId);
    const dst = oid(destinoId);
    const connection = this.tenant.connectionFor();
    const collection = (name: string) => connection.collection(name);
    const out: ReferenciasRepuntadas = {
      catalog: 0,
      recipes: 0,
      purchaseOrders: 0,
      productionOrders: 0,
      scans: 0,
      aliases: 0,
    };

    /** Cambia el producto dentro de un arreglo de renglones (receta, líneas…). */
    const repoint = async (
      name: string,
      filter: Record<string, unknown>,
      path: string,
    ): Promise<number> => {
      const updated = await collection(name).updateMany(
        { ...filter, [`${path}.productId`]: src },
        { $set: { [`${path}.$[line].productId`]: dst } },
        { arrayFilters: [{ 'line.productId': src }], session },
      );
      return updated.modifiedCount;
    };

    // 3. Catálogo del POS: vendibles hechos a mano que se abastecían del
    //    fusionado, y recetas y empaques que lo consumen. Sus vendibles
    //    automáticos se retiran al final (`syncCatalogRemoved`).
    const catalog = await collection('catalog_products').updateMany(
      { inventoryProductId: src, autoFromInventory: { $ne: true } },
      { $set: { inventoryProductId: dst } },
      { session },
    );
    out.catalog += catalog.modifiedCount;
    out.recipes += await repoint('catalog_products', {}, 'recipe');
    out.recipes += await repoint('catalog_products', {}, 'packaging');

    // 4. Recetas de lote: como insumo, y su propia receta si la tenía. Un
    //    terminado solo puede tener una receta vigente; si el que se queda ya
    //    tiene la suya, la del fusionado se desactiva en vez de pisarla.
    out.recipes += await repoint('bom_recipes', {}, 'lines');
    const ownBom = await collection('bom_recipes').findOne({ productId: src }, { session });
    if (ownBom) {
      const targetBom = await collection('bom_recipes').findOne({ productId: dst }, { session });
      await collection('bom_recipes').updateOne(
        { _id: ownBom._id },
        targetBom ? { $set: { active: false } } : { $set: { productId: dst } },
        { session },
      );
      out.recipes += 1;
    }

    // 5. Documentos que todavía van a mover inventario.
    out.purchaseOrders += await repoint('purchase_orders', { status: { $in: OPEN_PURCHASE_ORDERS } }, 'lines');
    const productionOutputs = await collection('production_orders').updateMany(
      { status: { $in: OPEN_PRODUCTION_ORDERS }, productId: src },
      { $set: { productId: dst } },
      { session },
    );
    out.productionOrders += productionOutputs.modifiedCount;
    out.productionOrders += await repoint('production_orders', { status: { $in: OPEN_PRODUCTION_ORDERS } }, 'lines');
    out.scans += await repoint(
      'invoice_scans',
      { status: { $nin: ['applied', 'discarded'] } },
      'lineDecisions',
    );

    // 6. Cómo lo llaman los proveedores: la próxima factura se empareja sola
    //    con el que se queda.
    const aliases = await collection('supplier_item_aliases').updateMany(
      { productId: src },
      { $set: { productId: dst } },
      { session },
    );
    out.aliases += aliases.modifiedCount;
    return out;
  }
}
