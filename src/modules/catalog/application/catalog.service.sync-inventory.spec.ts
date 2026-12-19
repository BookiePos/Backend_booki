import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Types } from 'mongoose';

// SWC emite `Object` como metadata para los @Prop() con uniones de literales y
// @nestjs/mongoose revienta al importar los esquemas. Aquí los modelos van
// mockeados. Mismo patrón que `sales/application/orders.service.checkout.spec.ts`.
vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: {
      createForClass: () => ({ index: () => undefined, pre: () => undefined }),
    },
  };
});

import { CatalogService } from './catalog.service';
import { vendiblesEnMemoria } from '../testing/repositorios-en-memoria.test';
import type { ProductoData } from '../../inventory/domain/producto';

/**
 * Qué ítem de inventario aparece solo en el POS.
 *
 * Esto estuvo roto en silencio y por eso hay test. La condición miraba
 * `itemType === 'product'`, pero la ficha de inventario crea su "Producto" como
 * `ingredient`: el tendero le ponía precio a la gaseosa, guardaba, y nunca
 * aparecía en la caja. No había error, ni log, ni forma de notarlo salvo abrir
 * el POS y no encontrarla. Lo que manda es el PRECIO, que es donde el usuario
 * declara que algo se vende; el tipo de ítem no decide.
 *
 * El servicio se instancia DIRECTAMENTE con dependencias mockeadas:
 * (vendibles, inventory, storage).
 */
describe('CatalogService.syncFromInventory · qué se vende solo', () => {
  const productId = new Types.ObjectId();
  const idItem = productId.toString();

  /** Ítem de inventario con lo mínimo que mira la sincronización. */
  function invItem(
    overrides: Partial<{
      itemType: string;
      active: boolean;
      salePrice?: number;
      variantAxes?: { name: string; values: string[] }[];
    }> = {},
  ): ProductoData {
    return {
      id: productId.toString(),
      _id: productId.toString(),
      sku: 'COCA400',
      name: 'Coca-Cola 400ml',
      itemType: 'ingredient',
      active: true,
      salePrice: 3_000,
      categoryId: undefined,
      ...overrides,
    } as unknown as ProductoData;
  }

  let vendibles: ReturnType<typeof vendiblesEnMemoria>;
  let storage: { remove: ReturnType<typeof vi.fn> };
  let service: CatalogService;

  /** Siembra el vendible AUTOMÁTICO que ya existe para el ítem. */
  function conAutomatico(extra: Record<string, unknown> = {}) {
    vendibles.filas.push(
      ...vendiblesEnMemoria([
        { sku: 'COCA400', inventoryProductId: idItem, autoFromInventory: true, salePrice: 3_000, ...extra },
      ]).filas,
    );
  }

  beforeEach(() => {
    vendibles = vendiblesEnMemoria();
    storage = { remove: vi.fn().mockResolvedValue(undefined) };
    service = new CatalogService(vendibles as never, {} as never, storage as never);
  });

  it('publica en el POS un "Producto" de inventario (ingredient) con precio', async () => {
    await service.syncFromInventory(invItem());

    expect(vendibles.crear).toHaveBeenCalledOnce();
    expect(vendibles.crear).toHaveBeenCalledWith(
      expect.objectContaining({
        sku: 'COCA400',
        name: 'Coca-Cola 400ml',
        salePrice: 3_000,
        sourceType: 'inventory',
        inventoryProductId: idItem,
        qtyPerUnit: 1,
        autoFromInventory: true,
      }),
    );
  });

  it('sigue publicando las variantes de retail, que son itemType product', async () => {
    await service.syncFromInventory(invItem({ itemType: 'product' }));

    expect(vendibles.crear).toHaveBeenCalledOnce();
  });

  it('publica también un montaje con precio (lo que sale de Producción)', async () => {
    await service.syncFromInventory(invItem({ itemType: 'assembly' }));

    expect(vendibles.crear).toHaveBeenCalledOnce();
  });

  it('no publica un insumo sin precio de venta', async () => {
    await service.syncFromInventory(invItem({ salePrice: undefined }));

    expect(vendibles.crear).not.toHaveBeenCalled();
  });

  it('no publica un ítem inactivo', async () => {
    await service.syncFromInventory(invItem({ active: false }));

    expect(vendibles.crear).not.toHaveBeenCalled();
  });

  it('no publica el padre-plantilla de variantes: agrupa, no se vende', async () => {
    await service.syncFromInventory(
      invItem({ variantAxes: [{ name: 'Talla', values: ['M', 'L'] }] }),
    );

    expect(vendibles.crear).not.toHaveBeenCalled();
  });

  it('retira del POS el vendible automático cuando el ítem pierde el precio', async () => {
    conAutomatico();

    await service.syncFromInventory(invItem({ salePrice: 0 }));

    expect(vendibles.eliminar).toHaveBeenCalledOnce();
    expect(vendibles.filas).toHaveLength(0);
    expect(vendibles.crear).not.toHaveBeenCalled();
  });

  it('al retirarlo borra también su foto del store', async () => {
    conAutomatico({ imagePathname: 'catalogo/b1/coca.jpg' });

    await service.syncFromInventory(invItem({ salePrice: 0 }));

    expect(storage.remove).toHaveBeenCalledWith('catalogo/b1/coca.jpg');
  });

  it('no duplica: si ya hay un vendible, lo actualiza en vez de crear otro', async () => {
    conAutomatico();

    await service.syncFromInventory(invItem({ salePrice: 4_500 }));

    expect(vendibles.actualizar).toHaveBeenCalledOnce();
    expect(vendibles.filas[0]!.salePrice).toBe(4_500);
    expect(vendibles.crear).not.toHaveBeenCalled();
  });

  it('no pisa un vendible creado a mano para el mismo ítem', async () => {
    vendibles.filas.push(
      ...vendiblesEnMemoria([{ sku: 'OTRO', inventoryProductId: idItem, autoFromInventory: false }]).filas,
    );

    await service.syncFromInventory(invItem());

    expect(vendibles.crear).not.toHaveBeenCalled();
    expect(vendibles.actualizar).not.toHaveBeenCalled();
  });
});
