import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';

// SWC emite `Object` como metadata para los @Prop() con uniones de literales y
// @nestjs/mongoose revienta al importar los esquemas. Mismo patrón que el resto
// de las pruebas.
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

import { StockService } from './stock.service';
import { crearFakesInventario } from './stock.fakes';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';

/**
 * Entrada de mercancía en la presentación en que llega.
 *
 * El proveedor despacha 3 bultos de harina y cobra por bulto; el sistema
 * costea por gramo porque así lo piden las recetas. La conversión se hace aquí
 * —no en la pantalla— para que sea una sola cuenta con un solo dueño.
 *
 * Lo que se protege: que "3" no entre como 3 gramos (inventario en cero y
 * alertas de reposición falsas) y que "$95.000" no quede como costo del gramo
 * (cada receta veinticinco mil veces más cara, en silencio).
 */
describe('StockService.entry · presentación de compra', () => {
  const sedeId = new Types.ObjectId();
  const harinaId = new Types.ObjectId();

  const user: JwtUser = {
    userId: 'u1',
    email: 'bodeguero@bookipos.local',
    name: 'Bodeguero',
    role: 'manager',
    sedeIds: [sedeId.toString()],
    permissions: [],
  } as unknown as JwtUser;

  let fakes: ReturnType<typeof crearFakesInventario>;
  let productos: { actualizar: ReturnType<typeof vi.fn> };
  let service: StockService;
  let producto: any;

  /** Harina: se consume en gramos y se compra en bultos de 25 kg. */
  function build(overrides: Record<string, unknown> = {}) {
    producto = {
      id: harinaId.toString(),
      _id: harinaId.toString(),
      name: 'Harina',
      unit: 'g',
      active: true,
      perishable: false,
      trackLots: true,
      cost: 3.8,
      purchaseUnit: 'bulto',
      purchaseFactor: 25_000,
      ...overrides,
    };
    // Sin muestra sembrada ni stock previo: todo parte de cero.
    fakes = crearFakesInventario();
    // El último costo de compra se guarda por el repositorio de fichas.
    productos = {
      actualizar: vi.fn(async (_id: string, cambios: any) => Object.assign(producto, cambios)),
    };

    service = new StockService(
      fakes.existencias,
      fakes.lotes,
      fakes.movimientos,
      fakes.transaccion,
      { getOrFail: vi.fn().mockResolvedValue(producto) } as never,
      { findOrFail: vi.fn().mockResolvedValue({ _id: sedeId }) } as never,
      productos as never,
    );
  }

  /** El único lote creado por la entrada. */
  function lote(): any {
    return fakes.state.lotes[0];
  }

  /** El único movimiento de kardex escrito. */
  function movimiento(): any {
    return fakes.state.movs[0];
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('3 bultos entran como 75.000 g y el precio del bulto queda por gramo', async () => {
    build();

    await service.entry(
      {
        productId: harinaId.toString(),
        sedeId: sedeId.toString(),
        qty: 3,
        unitCost: 95_000,
        inPurchaseUnits: true,
      } as never,
      user,
    );

    expect(fakes.state.items[0]!.qty).toBe(75_000);
    expect(lote().qty).toBe(75_000);
    expect(lote().initialQty).toBe(75_000);
    expect(lote().unitCost).toBe(3.8);
    expect(movimiento().delta).toBe(75_000);
    expect(movimiento().unitCost).toBe(3.8);
  });

  it('el último costo del producto se guarda por gramo, no por bulto', async () => {
    build({ cost: 3.8 });

    await service.entry(
      {
        productId: harinaId.toString(),
        sedeId: sedeId.toString(),
        qty: 2,
        unitCost: 100_000, // subió el bulto
        inPurchaseUnits: true,
      } as never,
      user,
    );

    expect(producto.cost).toBe(4); // 100.000 / 25.000
    expect(productos.actualizar).toHaveBeenCalled();
  });

  it('sin la marca, la entrada sigue siendo en unidades de consumo', async () => {
    build();

    await service.entry(
      {
        productId: harinaId.toString(),
        sedeId: sedeId.toString(),
        qty: 500,
        unitCost: 4,
      } as never,
      user,
    );

    // Aunque el producto TENGA presentación de compra: quien no la pide,
    // sigue hablando en gramos. Así los flujos viejos no cambian de sentido.
    expect(lote().qty).toBe(500);
    expect(lote().unitCost).toBe(4);
  });

  it('sin precio digitado, hereda el costo del producto sin convertirlo dos veces', async () => {
    build({ cost: 3.8 });

    await service.entry(
      {
        productId: harinaId.toString(),
        sedeId: sedeId.toString(),
        qty: 1,
        inPurchaseUnits: true,
      } as never,
      user,
    );

    expect(lote().qty).toBe(25_000);
    expect(lote().unitCost).toBe(3.8);
    expect(productos.actualizar).not.toHaveBeenCalled();
  });

  it('pedir la conversión en un producto sin presentación es un 400, no un silencio', async () => {
    // El peor desenlace posible sería aceptarlo como factor 1: "3 bultos"
    // entrarían como 3 gramos y el inventario quedaría en nada.
    build({ purchaseUnit: undefined, purchaseFactor: undefined });

    await expect(
      service.entry(
        {
          productId: harinaId.toString(),
          sedeId: sedeId.toString(),
          qty: 3,
          unitCost: 95_000,
          inPurchaseUnits: true,
        } as never,
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('una caja de 12 gaseosas funciona igual: la presentación no es solo de peso', async () => {
    build({ unit: 'und', purchaseUnit: 'caja', purchaseFactor: 12, cost: 3_000 });

    await service.entry(
      {
        productId: harinaId.toString(),
        sedeId: sedeId.toString(),
        qty: 5,
        unitCost: 36_000,
        inPurchaseUnits: true,
      } as never,
      user,
    );

    expect(lote().qty).toBe(60);
    expect(lote().unitCost).toBe(3_000);
  });
});
