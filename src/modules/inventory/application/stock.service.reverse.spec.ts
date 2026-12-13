import { describe, it, expect, vi, beforeEach } from 'vitest';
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
 * Devolución de stock al anular una venta.
 *
 * Anular tiene que dejar el inventario exactamente como estaba, y eso incluye
 * el LOTE del que salió cada unidad, no solo la cantidad total. Si la mercancía
 * volviera a un lote cualquiera, la cantidad consolidada cuadraría —así que
 * nadie lo notaría— pero el vencimiento y el costo quedarían asignados al lote
 * equivocado: se vendería como fresco algo que está por vencerse, y el margen de
 * la siguiente venta saldría con el costo de otro lote.
 *
 * `sales.service.void.spec.ts` ya comprueba que la reversa se llama UNA vez.
 * Aquí se comprueba qué hace esa reversa.
 */
describe('StockService.reverseSale · devolución por anulación', () => {
  const sedeId = new Types.ObjectId();
  const productId = new Types.ObjectId();
  const loteA = new Types.ObjectId();
  const loteB = new Types.ObjectId();

  const user: JwtUser = {
    userId: 'u1',
    email: 'cajero@bookipos.local',
    name: 'Cajero',
    role: 'cashier',
    sedeIds: [sedeId.toString()],
    permissions: [],
  } as unknown as JwtUser;

  let fakes: ReturnType<typeof crearFakesInventario>;
  let service: StockService;

  /** Parte sin existencias: la devolución las crea (upsert) y las va subiendo. */
  function build() {
    fakes = crearFakesInventario();
    service = new StockService(
      fakes.existencias,
      fakes.lotes,
      fakes.movimientos,
      fakes.transaccion,
      {
        getOrFail: vi.fn(async (id: string) => ({ id, _id: id, name: 'Harina' })),
      } as never,
      { findOrFail: vi.fn().mockResolvedValue({ _id: sedeId }) } as never,
      {} as never,
    );
  }

  /** Movimientos de kardex escritos. */
  function kardex(): any[] {
    return fakes.state.movs as any[];
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('devuelve cada porción a SU lote, no todo al primero', async () => {
    build();
    const devolver = vi.spyOn(fakes.lotes, 'devolver');

    await service.reverseSale(
      sedeId.toString(),
      [
        {
          productId: productId.toString(),
          qty: 25,
          consumedLots: [
            { lotId: loteA.toString(), qty: 10, unitCost: 3_000 },
            { lotId: loteB.toString(), qty: 15, unitCost: 3_200 },
          ],
        },
      ],
      user,
    );

    expect(devolver).toHaveBeenCalledTimes(2);
    expect(devolver.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      [loteA.toString(), 10],
      [loteB.toString(), 15],
    ]);
  });

  it('repone la cantidad total en la existencia consolidada', async () => {
    build();

    await service.reverseSale(
      sedeId.toString(),
      [
        {
          productId: productId.toString(),
          qty: 25,
          consumedLots: [{ lotId: loteA.toString(), qty: 25, unitCost: 3_000 }],
        },
      ],
      user,
    );

    expect(fakes.state.items).toHaveLength(1);
    expect(fakes.state.items[0]!.qty).toBe(25);
  });

  it('conserva el costo original de cada lote en el kardex', async () => {
    build();

    await service.reverseSale(
      sedeId.toString(),
      [
        {
          productId: productId.toString(),
          qty: 25,
          consumedLots: [
            { lotId: loteA.toString(), qty: 10, unitCost: 3_000 },
            { lotId: loteB.toString(), qty: 15, unitCost: 3_200 },
          ],
        },
      ],
      user,
    );

    const movs = kardex();
    expect(movs.map((m) => m.unitCost)).toEqual([3_000, 3_200]);
    expect(movs.map((m) => m.delta)).toEqual([10, 15]);
    expect(movs.every((m) => m.type === 'sale_void')).toBe(true);
  });

  it('el saldo del kardex sube porción a porción hasta la existencia final', async () => {
    build(); // había 0, se devuelven 25

    await service.reverseSale(
      sedeId.toString(),
      [
        {
          productId: productId.toString(),
          qty: 25,
          consumedLots: [
            { lotId: loteA.toString(), qty: 10, unitCost: 3_000 },
            { lotId: loteB.toString(), qty: 15, unitCost: 3_200 },
          ],
        },
      ],
      user,
    );

    // 0 → 10 → 25: el último saldo coincide con la existencia consolidada.
    expect(kardex().map((m) => m.balanceAfter)).toEqual([10, 25]);
  });

  it('un producto sin lotes se devuelve en una sola porción', async () => {
    build();
    const devolver = vi.spyOn(fakes.lotes, 'devolver');

    await service.reverseSale(
      sedeId.toString(),
      [{ productId: productId.toString(), qty: 7, consumedLots: [] }],
      user,
    );

    expect(devolver).not.toHaveBeenCalled();
    const movs = kardex();
    expect(movs).toHaveLength(1);
    expect(movs[0].delta).toBe(7);
    expect(movs[0].lotId).toBeUndefined();
  });

  it('devuelve todas las líneas de la venta, no solo la primera', async () => {
    build();
    const otroProducto = new Types.ObjectId();

    await service.reverseSale(
      sedeId.toString(),
      [
        {
          productId: productId.toString(),
          qty: 5,
          consumedLots: [{ lotId: loteA.toString(), qty: 5, unitCost: 3_000 }],
        },
        {
          productId: otroProducto.toString(),
          qty: 5,
          consumedLots: [{ lotId: loteB.toString(), qty: 5, unitCost: 1_000 }],
        },
      ],
      user,
    );

    expect(fakes.state.items).toHaveLength(2);
    expect(kardex()).toHaveLength(2);
  });

  it('crea la existencia si el producto ya no la tenía en esa sede', async () => {
    build();

    await service.reverseSale(
      sedeId.toString(),
      [{ productId: productId.toString(), qty: 5, consumedLots: [] }],
      user,
    );

    // upsert: si la fila se borró entre la venta y la anulación, la devolución
    // no puede perderse en silencio.
    expect(fakes.state.items).toEqual([expect.objectContaining({ productId: productId.toString(), qty: 5 })]);
  });
});
