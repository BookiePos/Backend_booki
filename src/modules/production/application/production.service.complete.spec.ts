import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { nuevoIdDePrueba, ordenesProduccionEnMemoria } from '../testing/ordenes-en-memoria.test';
import type { OrdenProduccionData } from '../domain/produccion';

// SWC emite `Object` como metadata de tipo para los @Prop() con uniones de
// literales, y @nestjs/mongoose lanza al no poder inferirlo. Estos tests no
// usan los esquemas reales (los modelos van mockeados), así que neutralizamos
// los decoradores para poder importar el servicio.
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

// El catálogo arrastra el cliente de Supabase Storage, que no hace falta aquí.
// Se corta la cadena de imports en seco.
vi.mock('../../catalog/application/catalog.service', () => ({
  CatalogService: class {},
}));

import { ProductionService } from './production.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';

/**
 * Cierre de una orden de producción.
 *
 * Se instancia el servicio DIRECTAMENTE con dependencias mockeadas (sin DI de
 * Nest ni Mongo real). El constructor es:
 *   (boms, orders, contadores, products, stock, catalog, ledgerPosting)
 *
 * Lo que se protege aquí es lo que duele si se rompe: que un reintento no
 * consuma los insumos dos veces, y que el costo del terminado salga del costo
 * REAL de los lotes consumidos y no de un promedio del catálogo.
 */
describe('ProductionService.complete', () => {
  const sedeId = nuevoIdDePrueba();
  const orderId = nuevoIdDePrueba();
  const harinaId = nuevoIdDePrueba();
  const levaduraId = nuevoIdDePrueba();
  const panId = nuevoIdDePrueba();

  const user: JwtUser = {
    userId: 'u1',
    email: 'panadero@bookipos.local',
    name: 'Panadero',
    role: 'manager',
    sedeIds: [sedeId],
    permissions: [],
  } as unknown as JwtUser;

  /** Orden abierta: 120 panes con 25 kg de harina y 0.5 kg de levadura. */
  function openOrderDoc() {
    return {
      id: orderId,
      sedeId,
      status: 'in_progress',
      number: 'OP-000007',
      date: '2026-09-07',
      productId: panId,
      productName: 'Pan francés',
      unit: 'und',
      plannedQty: 120,
      producedQty: 0,
      extraCost: 30_000,
      // Sin escribir, como las órdenes creadas antes de que el empaque se
      // separara de la mano de obra.
      packagingCost: undefined as number | undefined,
      lines: [
        {
          productId: harinaId,
          description: 'Harina · 10001',
          unit: 'kg',
          qty: 25,
          qtyConsumed: 0,
          unitCost: 0,
          subtotal: 0,
        },
        {
          productId: levaduraId,
          description: 'Levadura · 10002',
          unit: 'kg',
          qty: 0.5,
          qtyConsumed: 0,
          unitCost: 0,
          subtotal: 0,
        },
      ],
    };
  }

  let boms: any;
  let orders: ReturnType<typeof ordenesProduccionEnMemoria>;
  let contadores: any;
  let products: any;
  let stock: any;
  let ledgerPosting: any;
  let service: ProductionService;
  /** La orden guardada (el repositorio entrega copias). */
  let order: OrdenProduccionData;

  beforeEach(() => {
    // La reserva del cierre aplica los cambios sobre la fila, como Mongo con
    // `{ new: true }`: devuelve la orden YA cerrada. Sin esto el test
    // comprobaría el stub, no el servicio.
    orders = ordenesProduccionEnMemoria([openOrderDoc() as never]);
    order = orders.filas[0]!;

    boms = {};
    contadores = {};
    products = {
      getOrFail: vi.fn(async (id: string) => ({
        id,
        _id: id,
        name: 'Pan francés',
        unit: 'und',
        perishable: false,
        cost: 0,
        active: true,
      })),
    };
    stock = {
      // Hay de sobra de los dos insumos.
      availableQty: vi.fn().mockResolvedValue(1_000),
      // Dos lotes de harina a distinto costo + un lote de levadura.
      consumeLines: vi.fn().mockResolvedValue([
        {
          product: { _id: harinaId, name: 'Harina', cost: 3_000 },
          portions: [
            { qty: 10, lot: { unitCost: 3_000 } },
            { qty: 15, lot: { unitCost: 3_200 } },
          ],
        },
        {
          product: { _id: levaduraId, name: 'Levadura', cost: 20_000 },
          portions: [{ qty: 0.5, lot: { unitCost: 20_000 } }],
        },
      ]),
      entry: vi.fn().mockResolvedValue({}),
    };
    ledgerPosting = { postProductionOrder: vi.fn().mockResolvedValue(undefined) };

    service = new ProductionService(
      boms,
      orders as never,
      contadores,
      products,
      stock,
      {} as any,
      ledgerPosting,
    );
  });

  it('asienta lo que el terminado vale de más que sus insumos (ítem 1.20)', async () => {
    order.packagingCost = 24_000;

    await service.complete(orderId, {}, user);

    expect(ledgerPosting.postProductionOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId,
        valorTerminado: 141_960,
        materiales: 88_000,
        manoDeObra: 30_000,
      }),
    );
  });

  it('costea el terminado con el costo real de los lotes consumidos', async () => {
    const result = await service.complete(orderId, {}, user);

    // Harina: 10×3.000 + 15×3.200 = 78.000. Levadura: 0,5×20.000 = 10.000.
    expect(result.materialsCost).toBe(88_000);
    // Más la mano de obra del lote (30.000).
    expect(result.totalCost).toBe(117_960); // 983 x 120; el gasto fue 118.000, ver el cierre
    // Repartido entre las 120 unidades planeadas.
    expect(result.unitCost).toBe(Math.round(118_000 / 120));

    // Cada renglón queda con su costo real, no con el del catálogo.
    expect(result.lines[0]?.subtotal).toBe(78_000);
    expect(result.lines[1]?.subtotal).toBe(10_000);
  });

  it('suma el empaque del lote al costo del terminado', async () => {
    // La receta cobra 24.000 de bolsas por lote, aparte de la mano de obra.
    order.packagingCost = 24_000;

    const result = await service.complete(orderId, {}, user);

    // 88.000 de materiales + 30.000 de mano de obra + 24.000 de empaque.
    expect(result.totalCost).toBe(141_960);
    expect(result.unitCost).toBe(Math.round(142_000 / 120));
  });

  it('lo que entra a bodega cuadra con la orden: totalCost = unitCost x salida', async () => {
    // 142.000 / 120 = 1.183,33 -> 1.183; 1.183 x 120 = 141.960. La orden debe
    // decir lo mismo que el inventario valora, no 40 pesos que nadie ve.
    order.packagingCost = 24_000;

    const result = await service.complete(orderId, {}, user);

    expect(result.unitCost).toBe(1_183);
    expect(result.totalCost).toBe(result.unitCost * 120);
    const entrada = stock.entry.mock.calls[0]![0];
    expect(entrada.unitCost * entrada.qty).toBe(result.totalCost);
  });

  it('cuesta igual que antes si la receta no trae empaque escrito', async () => {
    // Las recetas de antes de esta versión no tienen el campo. Que eso valga
    // cero es lo que deja intactos los costos que ya estaban calculados.
    expect(order.packagingCost).toBeUndefined();

    const result = await service.complete(orderId, {}, user);

    expect(result.totalCost).toBe(117_960);
  });

  it('reparte el costo entre la salida REAL, no entre la planeada', async () => {
    // Se planearon 120 panes pero salieron 114: el costo unitario sube.
    const result = await service.complete(
      orderId,
      { producedQty: 114 },
      user,
    );

    expect(result.producedQty).toBe(114);
    expect(result.unitCost).toBe(Math.round(118_000 / 114));
    expect(stock.entry).toHaveBeenCalledWith(
      expect.objectContaining({ qty: 114, unitCost: Math.round(118_000 / 114) }),
      user,
      { movementType: 'production_in' },
    );
  });

  it('descuenta los insumos como salida de producción, no como venta', async () => {
    await service.complete(orderId, {}, user);

    expect(stock.consumeLines).toHaveBeenCalledWith(
      'production_out',
      sedeId,
      [
        { productId: harinaId, qty: 25 },
        { productId: levaduraId, qty: 0.5 },
      ],
      user,
      { note: 'Producción OP-000007' },
    );
  });

  it('no vuelve a consumir si la reserva atómica no gana la carrera', async () => {
    // Otra llamada cerró la orden entre medias: la reserva condicionada al
    // estado abierto no encuentra ninguna orden y devuelve null.
    orders.reservarCierre.mockResolvedValue(null);

    await service.complete(orderId, {}, user);

    expect(stock.consumeLines).not.toHaveBeenCalled();
    expect(stock.entry).not.toHaveBeenCalled();
  });

  it('rechaza el cierre si falta algún insumo, sin tocar el inventario', async () => {
    stock.availableQty = vi.fn(async (productId: string) =>
      productId === harinaId ? 4 : 1_000,
    );

    await expect(
      service.complete(orderId, {}, user),
    ).rejects.toBeInstanceOf(BadRequestException);

    // La orden sigue abierta y nada se movió.
    expect(orders.reservarCierre).not.toHaveBeenCalled();
    expect(stock.consumeLines).not.toHaveBeenCalled();
  });

  it('exige vencimiento cuando el terminado es perecedero', async () => {
    products.getOrFail = vi.fn().mockResolvedValue({
      id: panId,
      _id: panId,
      name: 'Pan francés',
      unit: 'und',
      perishable: true,
      cost: 0,
      active: true,
    });

    await expect(
      service.complete(orderId, {}, user),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(stock.consumeLines).not.toHaveBeenCalled();
  });

  it('no reabre una orden ya terminada', async () => {
    order.status = 'done';

    await expect(
      service.complete(orderId, {}, user),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(stock.consumeLines).not.toHaveBeenCalled();
  });
});

describe('ProductionService · empaque de la receta al planear la orden', () => {
  const panId = nuevoIdDePrueba();
  const harinaId = nuevoIdDePrueba();
  const output = { id: panId, _id: panId, name: 'Pan francés' };

  function servicio(bom: Record<string, unknown> | null) {
    const products = {
      getOrFail: vi.fn(async (id: string) => ({
        id,
        _id: id,
        name: 'Harina',
        sku: '10001',
        unit: 'kg',
        active: true,
      })),
    };
    const service = new ProductionService(
      {} as any,
      {} as any,
      {} as any,
      products as any,
      {} as any,
      {} as any,
      {} as any, // ledgerPosting: create() no asienta
    );
    vi.spyOn(service, 'bomForProduct').mockResolvedValue(bom as any);
    return service as any;
  }

  const receta = {
    id: nuevoIdDePrueba(),
    outputQty: 100,
    extraCost: 30_000,
    packagingCost: 10_001,
    lines: [{ productId: harinaId, qty: 20 }],
  };

  it('prorratea el empaque como la mano de obra y lo cierra en COP entero', async () => {
    // 40 de 100 unidades: 10.001 * 0,4 = 4.000,4 -> 4.000
    const r = await servicio(receta).resolveLines(output, 40, undefined, undefined, undefined);
    expect(r.packagingCost).toBe(4_000);
    expect(r.extraCost).toBe(12_000);
    expect(Number.isInteger(r.packagingCost)).toBe(true);
  });

  it('una receta anterior sin el campo cuenta cero, no NaN', async () => {
    const { packagingCost: _omitido, ...vieja } = receta;
    const r = await servicio(vieja).resolveLines(output, 40, undefined, undefined, undefined);
    expect(r.packagingCost).toBe(0);
  });

  it('lo escrito a mano en la orden manda sobre la receta', async () => {
    const r = await servicio(receta).resolveLines(output, 40, undefined, undefined, 2_500.4);
    expect(r.packagingCost).toBe(2_500);
  });
});
