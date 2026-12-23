import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';

// Mismo patrón que el resto de las pruebas: SWC y los @Prop().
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

import { crearFakesInventario } from './stock.fakes';
import { ProductMergeService } from './product-merge.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';

/**
 * Fusionar productos duplicados.
 *
 * Lo que se protege:
 *  1. que las existencias se sumen sede por sede y el kardex de los dos
 *     productos explique el cambio, cuadrado;
 *  2. que lo abierto pase al que se queda y lo ya ocurrido (ventas, compras
 *     recibidas) conserve su historial;
 *  3. que una fusión imposible (otra unidad) se rechace sin tocar nada.
 */
describe('ProductMergeService.merge', () => {
  const user = { userId: 'u1', email: 'due@negocio.com' } as unknown as JwtUser;
  const sedeA = new Types.ObjectId().toString();
  const sedeB = new Types.ObjectId().toString();
  const targetId = new Types.ObjectId();
  const sourceId = new Types.ObjectId();

  let docs: Record<string, any>;
  let fakes: ReturnType<typeof crearFakesInventario>;
  let productos: { marcarFusionado: any; fijarCampos: any };
  let fusion: { repuntarReferencias: any };
  let products: any;
  let service: ProductMergeService;

  beforeEach(() => {
    docs = {
      [targetId.toString()]: {
        id: targetId.toString(),
        _id: targetId.toString(),
        sku: 'COCA-ORIG',
        name: 'Coca cola original',
        unit: 'und',
        active: true,
        trackLots: false,
        cost: 2500,
      },
      [sourceId.toString()]: {
        id: sourceId.toString(),
        _id: sourceId.toString(),
        sku: 'COCA-FRIO',
        name: 'Coca cola regular friopack',
        unit: 'Unidad',
        active: true,
        trackLots: false,
        cost: 2600,
        barcode: '7702535011119',
      },
    };
    // El fusionado tiene 10 en la sede A y 0 en la B; el que se queda ya tenía 5 en la A.
    fakes = crearFakesInventario({
      items: [
        { id: 'o1', _id: 'o1', productId: sourceId.toString(), sedeId: sedeA, qty: 10 },
        { id: 'o2', _id: 'o2', productId: sourceId.toString(), sedeId: sedeB, qty: 0 },
        { id: 't1', _id: 't1', productId: targetId.toString(), sedeId: sedeA, qty: 5 },
      ],
    });
    productos = { marcarFusionado: vi.fn(async () => undefined), fijarCampos: vi.fn(async () => undefined) };
    fusion = {
      repuntarReferencias: vi.fn(async () => ({
        catalog: 1, recipes: 2, purchaseOrders: 1, productionOrders: 1, scans: 1, aliases: 1,
      })),
    };
    products = {
      getOrFail: vi.fn(async (id: string) => docs[id]),
      syncCatalogRemoved: vi.fn(async () => undefined),
      syncCatalogFor: vi.fn(async () => undefined),
    };
    service = new ProductMergeService(
      productos as never,
      fakes.existencias,
      fakes.lotes,
      fakes.movimientos,
      fusion as never,
      fakes.transaccion,
      products,
    );
  });

  const merge = () =>
    service.merge(targetId.toString(), [sourceId.toString()], user);

  it('suma las existencias de cada sede y deja el kardex cuadrado', async () => {
    const result = await merge();

    // Solo la sede con existencias se traslada; el fusionado queda en cero.
    const destino = fakes.state.items.find((i) => i.id === 't1')!;
    expect(destino.qty).toBe(15);
    expect(fakes.state.items.find((i) => i.id === 'o1')!.qty).toBe(0);
    expect(fakes.state.items).toHaveLength(3);

    expect(fakes.state.movs).toHaveLength(2);
    const [salida, entrada] = fakes.state.movs;
    expect(salida).toMatchObject({ type: 'merge_out', productId: sourceId.toString(), delta: -10, balanceAfter: 0 });
    expect(entrada).toMatchObject({ type: 'merge_in', productId: targetId.toString(), delta: 10, balanceAfter: 15 });
    expect(salida!.delta + entrada!.delta).toBe(0);
    expect(result.stockMoved).toBe(10);
    expect(result).toMatchObject({ catalog: 1, recipes: 2, purchaseOrders: 1, productionOrders: 1, scans: 1, aliases: 1 });
  });

  it('el fusionado queda inactivo apuntando al que se queda, que hereda lo que le faltaba', async () => {
    await merge();

    expect(productos.marcarFusionado).toHaveBeenCalledWith(
      sourceId.toString(),
      targetId.toString(),
      undefined,
    );
    // Tenía costo propio: no se pisa. No tenía código de barras: lo hereda.
    expect(productos.fijarCampos).toHaveBeenCalledWith(
      targetId.toString(),
      { barcode: '7702535011119' },
      undefined,
    );
  });

  it('si la transacción repite el callback, el reintento vuelve a heredar y no duplica los conteos', async () => {
    // Una transacción que aborta el primer intento (interbloqueo) y repite: lo
    // que el primer intento dejó en memoria no puede contar para el segundo.
    const repetidora = {
      ejecutar: async <T>(fn: (u?: never) => Promise<T>): Promise<T> => {
        await fn(undefined);
        return fn(undefined);
      },
    };
    service = new ProductMergeService(
      productos as never,
      fakes.existencias,
      fakes.lotes,
      fakes.movimientos,
      fusion as never,
      repetidora as never,
      products,
    );
    const result = await merge();

    expect(productos.fijarCampos).toHaveBeenCalledTimes(2);
    expect(productos.fijarCampos).toHaveBeenLastCalledWith(targetId.toString(), { barcode: '7702535011119' }, undefined);
    expect(result).toMatchObject({ catalog: 1, recipes: 2, purchaseOrders: 1, productionOrders: 1, scans: 1, aliases: 1 });
  });

  it('reasigna lo abierto con el repositorio de referencias, dentro de la transacción', async () => {
    await merge();

    expect(fusion.repuntarReferencias).toHaveBeenCalledTimes(1);
    expect(fusion.repuntarReferencias).toHaveBeenCalledWith(
      sourceId.toString(),
      targetId.toString(),
      undefined,
    );
    expect(fakes.llamadas.transacciones).toBe(1);
  });

  it('rechaza unidades distintas sin tocar nada', async () => {
    docs[sourceId.toString()].unit = 'kg';

    await expect(merge()).rejects.toThrow(/unidades distintas/);
    expect(fakes.llamadas.transacciones).toBe(0);
    expect(productos.marcarFusionado).not.toHaveBeenCalled();
    expect(fusion.repuntarReferencias).not.toHaveBeenCalled();
  });

  it('no fusiona un producto consigo mismo', async () => {
    await expect(
      service.merge(targetId.toString(), [targetId.toString()], user),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('si el que se queda controla lotes y el fusionado no, sus existencias entran como lote', async () => {
    docs[targetId.toString()].trackLots = true;

    await merge();

    expect(fakes.state.lotes).toHaveLength(1);
    expect(fakes.state.lotes[0]).toMatchObject({
      productId: targetId.toString(),
      sedeId: sedeA,
      qty: 10,
      lotCode: 'FUSION-COCA-FRIO',
    });
  });

  it('al terminar rehace el catálogo del POS de los dos productos', async () => {
    await merge();

    expect(products.syncCatalogRemoved).toHaveBeenCalledWith(sourceId.toString());
    expect(products.syncCatalogFor).toHaveBeenCalledTimes(1);
  });
});
