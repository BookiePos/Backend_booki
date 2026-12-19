import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreatePriceListDto,
  UpdatePriceListDto,
} from './dto/price-list.dto';
import { PriceListRules, resolveUnitPrice } from '../domain/price-list';
import type { ListaPreciosData } from '../domain/producto-vendible';
import {
  LISTA_PRECIOS_REPOSITORY,
  type ListaPreciosRepository,
} from '../domain/repositories/lista-precios.repository';
import {
  PRODUCTO_VENDIBLE_REPOSITORY,
  type ProductoVendibleRepository,
} from '../domain/repositories/producto-vendible.repository';

/**
 * Listas de precios: mayorista, detal, distribuidor.
 *
 * Guarda las reglas; quién las resuelve es `domain/price-list.ts`, que no sabe
 * de Mongo y por eso se puede probar sola. Este servicio es el único que las
 * lee desde la base.
 *
 * La comanda del restaurante NO pasa por aquí y no hace falta: sus precios son
 * un acumulado en pantalla, y la cuenta definitiva la arma `SalesService`
 * releyendo el catálogo, que sí aplica la lista.
 */
@Injectable()
export class PriceListsService {
  constructor(
    @Inject(LISTA_PRECIOS_REPOSITORY)
    private readonly listas: ListaPreciosRepository,
    @Inject(PRODUCTO_VENDIBLE_REPOSITORY)
    private readonly vendibles: ProductoVendibleRepository,
  ) {}

  list(includeInactive = false): Promise<ListaPreciosData[]> {
    return this.listas.listar(!includeInactive);
  }

  async getOrFail(id: string): Promise<ListaPreciosData> {
    const doc = await this.listas.buscarPorId(id);
    if (!doc) throw new NotFoundException('Lista de precios no encontrada');
    return doc;
  }

  /**
   * Valida que los productos de la lista existan y que no haya dos escalones
   * con la misma cantidad mínima para el mismo producto.
   *
   * Lo segundo no rompe nada —`pickTier` desempata por el precio más barato—
   * pero casi siempre es que alguien quiso corregir un precio y terminó
   * agregando otro renglón, así que se avisa en vez de dejarlo pasar.
   */
  private async assertItems(items: CreatePriceListDto['items']): Promise<void> {
    if (!items || items.length === 0) return;

    const ids = [...new Set(items.map((i) => i.catalogProductId))];
    if ((await this.vendibles.contarPorIds(ids)) !== ids.length) {
      throw new BadRequestException(
        'La lista tiene precios de productos que ya no existen en el catálogo',
      );
    }

    const vistos = new Set<string>();
    for (const item of items) {
      const clave = `${item.catalogProductId}:${item.minQty ?? 0}`;
      if (vistos.has(clave)) {
        throw new BadRequestException(
          'Hay dos precios para el mismo producto con la misma cantidad mínima',
        );
      }
      vistos.add(clave);
    }
  }

  async create(dto: CreatePriceListDto): Promise<ListaPreciosData> {
    await this.assertItems(dto.items);
    return this.listas.crear({
      name: dto.name.trim(),
      description: dto.description?.trim() || undefined,
      discountPercent: dto.discountPercent ?? 0,
      items: (dto.items ?? []).map((i) => ({
        catalogProductId: i.catalogProductId,
        price: i.price,
        minQty: i.minQty,
      })),
      active: dto.active ?? true,
    });
  }

  async update(
    id: string,
    dto: UpdatePriceListDto,
  ): Promise<ListaPreciosData> {
    await this.getOrFail(id);
    if (dto.items !== undefined) await this.assertItems(dto.items);

    const actualizada = await this.listas.actualizar(id, {
      name: dto.name?.trim(),
      description:
        dto.description === undefined ? undefined : dto.description.trim() || null,
      discountPercent: dto.discountPercent,
      items: dto.items?.map((i) => ({
        catalogProductId: i.catalogProductId,
        price: i.price,
        minQty: i.minQty,
      })),
      active: dto.active,
    });
    if (!actualizada) throw new NotFoundException('Lista de precios no encontrada');
    return actualizada;
  }

  /**
   * Se desactiva en vez de borrarse: las ventas viejas guardan el precio que
   * cobraron, pero los clientes siguen apuntando a la lista y un borrado
   * dejaría esa referencia colgando.
   */
  async deactivate(id: string): Promise<{ ok: boolean }> {
    await this.getOrFail(id);
    await this.listas.actualizar(id, { active: false });
    return { ok: true };
  }

  /**
   * Reglas de una lista, listas para `resolveUnitPrice`. Devuelve `null`
   * cuando no hay lista o está desactivada: el precio de mostrador.
   *
   * Una lista desactivada NO se aplica aunque el cliente la tenga asignada.
   * Es la forma de dejar de vender a mayorista sin tener que editar cliente
   * por cliente.
   */
  async rulesFor(id?: string | null): Promise<PriceListRules | null> {
    if (!id) return null;
    const doc = await this.listas.buscarPorId(id);
    if (!doc || !doc.active) return null;
    return {
      discountPercent: doc.discountPercent,
      items: doc.items.map((i) => ({
        catalogProductId: i.catalogProductId,
        price: i.price,
        minQty: i.minQty,
      })),
    };
  }

  /**
   * Vista previa de cómo quedaría el catálogo con una lista: lo usa la
   * pantalla para mostrar "mostrador $3.000 · mayorista $2.640" sin que cada
   * cliente tenga que repetir la cuenta a mano.
   */
  async preview(
    id: string,
    qty = 1,
  ): Promise<
    { catalogProductId: string; name: string; base: number; price: number }[]
  > {
    const rules = await this.rulesFor(id);
    const products = await this.vendibles.listarActivosResumen();
    return products.map((p) => ({
      catalogProductId: p.id,
      name: p.name,
      base: p.salePrice,
      price: resolveUnitPrice({
        basePrice: p.salePrice,
        qty,
        catalogProductId: p.id,
        list: rules,
      }),
    }));
  }
}
