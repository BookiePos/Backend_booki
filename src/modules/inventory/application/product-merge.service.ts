import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import {
  EXISTENCIA_REPOSITORY,
  type ExistenciaRepository,
} from '../domain/repositories/existencia.repository';
import {
  LOTE_REPOSITORY,
  type LoteRepository,
} from '../domain/repositories/lote.repository';
import {
  MOVIMIENTO_REPOSITORY,
  type MovimientoRepository,
} from '../domain/repositories/movimiento.repository';
import {
  PRODUCTO_REPOSITORY,
  type ProductoRepository,
} from '../domain/repositories/producto.repository';
import {
  FUSION_PRODUCTOS_REPOSITORY,
  type FusionProductosRepository,
} from '../domain/repositories/fusion-productos.repository';
import {
  TRANSACCION_INVENTARIO,
  type TransaccionInventario,
  type UnidadDeTrabajo,
} from '../domain/repositories/unidad-de-trabajo';
import type { ProductoData } from '../domain/producto';
import { ProductsService } from './products.service';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { MovementType } from '../domain/inventory.constants';
import { mergeProblem } from '../domain/product-merge';

export interface MergeProductsResult {
  targetId: string;
  mergedIds: string[];
  /** Cantidad trasladada, sumando todas las sedes (en la unidad del producto). */
  stockMoved: number;
  lots: number;
  /** Vendibles del POS que se abastecían del producto fusionado. */
  catalog: number;
  /** Renglones de receta, empaque o receta de lote que ahora usan el que se queda. */
  recipes: number;
  purchaseOrders: number;
  productionOrders: number;
  aliases: number;
  scans: number;
}

/**
 * Fusiona productos duplicados en uno.
 *
 * Todo lo que todavía va a MOVER inventario pasa al producto que se queda: sus
 * existencias, lotes, recetas del POS y de producción, compras y órdenes de
 * producción abiertas, facturas escaneadas sin aplicar y los alias con que lo
 * reconocen los proveedores. Lo que ya PASÓ no se reescribe: ventas,
 * devoluciones, compras recibidas, órdenes terminadas y el kardex conservan el
 * producto con que ocurrieron, que es lo que dice el papel.
 *
 * El fusionado no se borra: queda inactivo y apuntando al que se queda
 * (`mergedInto`), para que su historial siga teniendo a quién referirse.
 *
 * Las colecciones de otros módulos se tocan con la conexión de la empresa y no
 * con sus modelos: inyectarlos aquí obligaría al inventario a importar compras,
 * producción, catálogo y facturas, que ya lo importan a él.
 */
@Injectable()
export class ProductMergeService {
  private readonly logger = new Logger(ProductMergeService.name);

  constructor(
    @Inject(PRODUCTO_REPOSITORY)
    private readonly productos: ProductoRepository,
    @Inject(EXISTENCIA_REPOSITORY)
    private readonly existencias: ExistenciaRepository,
    @Inject(LOTE_REPOSITORY)
    private readonly lotes: LoteRepository,
    @Inject(MOVIMIENTO_REPOSITORY)
    private readonly movimientos: MovimientoRepository,
    @Inject(FUSION_PRODUCTOS_REPOSITORY)
    private readonly fusion: FusionProductosRepository,
    @Inject(TRANSACCION_INVENTARIO)
    private readonly transaccion: TransaccionInventario,
    private readonly products: ProductsService,
  ) {}

  async merge(
    targetId: string,
    sourceIds: string[],
    user: JwtUser,
  ): Promise<MergeProductsResult> {
    const ids = [...new Set(sourceIds.map(String))].filter((id) => id !== targetId);
    if (ids.length === 0) {
      throw new BadRequestException(
        'Elige al menos otro producto para fusionar con este.',
      );
    }

    // Todo se valida ANTES de tocar nada: una fusión a medias es peor que
    // ninguna.
    const target = await this.products.getOrFail(targetId);
    const sources = await Promise.all(ids.map((id) => this.products.getOrFail(id)));
    for (const source of sources) {
      const problem = mergeProblem(target, source);
      if (problem) throw new BadRequestException(problem);
    }

    const result: MergeProductsResult = {
      targetId,
      mergedIds: ids,
      stockMoved: 0,
      lots: 0,
      catalog: 0,
      recipes: 0,
      purchaseOrders: 0,
      productionOrders: 0,
      aliases: 0,
      scans: 0,
    };

    // La transacción puede REPETIR el callback (interbloqueo, error transitorio):
    // cada intento parte de una copia limpia del destino y de contadores en cero,
    // y solo el intento que confirma los publica. Si no, el segundo intento veía
    // el costo heredado en memoria por el primero (ya revertido), no lo volvía a
    // escribir y el destino quedaba sin costo; y los conteos salían dobles.
    const conteos = await this.transaccion.ejecutar(async (unidad) => {
      const destino = { ...target };
      const parcial: MergeProductsResult = { ...result, mergedIds: [...ids] };
      for (const source of sources) {
        await this.absorb(destino, source, user, parcial, unidad);
      }
      return parcial;
    });
    Object.assign(result, conteos);

    // El vendible automático del POS se rehace fuera de la transacción, como
    // en el resto del inventario: el catálogo no participa del arrastre.
    for (const source of sources) {
      await this.products.syncCatalogRemoved(source.id);
    }
    await this.products.syncCatalogFor(await this.products.getOrFail(targetId));

    this.logger.log(
      `Fusión en ${target.sku}: ${sources.map((s) => s.sku).join(', ')} · ${result.stockMoved} ${target.unit} trasladadas`,
    );
    return result;
  }

  /** Pasa todo lo vivo de `source` a `target` y deja `source` inactivo. */
  private async absorb(
    target: ProductoData,
    source: ProductoData,
    user: JwtUser,
    result: MergeProductsResult,
    unidad?: UnidadDeTrabajo,
  ): Promise<void> {
    const src = source.id;
    const dst = target.id;
    const note = `Fusión: ${source.name} (${source.sku}) → ${target.name} (${target.sku})`;

    // 1. Existencias, sede por sede. Se registran como movimientos y no como
    //    un cambio silencioso: en el kardex de cada producto tiene que verse
    //    por qué su saldo cambió.
    const items = await this.existencias.listarDeProducto(src, unidad);
    for (const item of items) {
      const qty = item.qty;
      if (!qty) continue;

      const merged = await this.existencias.sumar(dst, item.sedeId, qty, unidad);
      await this.existencias.ponerEnCero(item.id, unidad);

      // Si el que se queda controla lotes y el fusionado no, sus existencias
      // entrarían sin lote y el consumo FEFO no las encontraría.
      if (target.trackLots && !source.trackLots && qty > 0) {
        await this.lotes.crear(
          {
            productId: dst,
            sedeId: item.sedeId,
            lotCode: `FUSION-${source.sku}`,
            qty,
            initialQty: qty,
            unitCost: source.cost ?? 0,
            receivedAt: new Date(),
          },
          unidad,
        );
      }

      await this.movimientos.registrar(
        [
          {
            type: 'merge_out' satisfies MovementType,
            productId: src,
            sedeId: item.sedeId,
            delta: -qty,
            balanceAfter: 0,
            unitCost: source.cost ?? 0,
            note,
            userId: user.userId,
            userEmail: user.email,
          },
          {
            type: 'merge_in' satisfies MovementType,
            productId: dst,
            sedeId: item.sedeId,
            delta: qty,
            balanceAfter: merged.qty ?? qty,
            unitCost: source.cost ?? 0,
            note,
            userId: user.userId,
            userEmail: user.email,
          },
        ],
        { unidad, ordenado: true },
      );
      result.stockMoved += qty;
    }

    // 2. Lotes.
    result.lots += await this.lotes.reasignarProducto(src, dst, unidad);

    // 3 a 6. Catálogo del POS, recetas, documentos abiertos y alias de
    //    proveedor: viven en colecciones de otros módulos.
    const refs = await this.fusion.repuntarReferencias(src, dst, unidad);
    result.catalog += refs.catalog;
    result.recipes += refs.recipes;
    result.purchaseOrders += refs.purchaseOrders;
    result.productionOrders += refs.productionOrders;
    result.scans += refs.scans;
    result.aliases += refs.aliases;

    // 7. Fichas. El que se queda hereda lo que no tenía; no pisa lo que ya
    //    tenía, que es lo que la persona eligió conservar.
    await this.productos.marcarFusionado(src, dst, unidad);
    const inherited: { barcode?: string; cost?: number; salePrice?: number } = {};
    if (!target.barcode && source.barcode) inherited.barcode = source.barcode;
    if (!target.cost && source.cost) inherited.cost = source.cost;
    if (!target.salePrice && source.salePrice) inherited.salePrice = source.salePrice;
    if (Object.keys(inherited).length > 0) {
      await this.productos.fijarCampos(dst, inherited, unidad);
      // Para que un segundo fusionado no vuelva a heredar lo mismo.
      Object.assign(target, inherited);
    }
  }
}
