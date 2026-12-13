import { describe, it, expect, vi } from 'vitest';
import { Types } from 'mongoose';

// Mismo patrón que el resto de las pruebas de stock.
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
 * Existencias de ejemplo de una plantilla (6.6): NO son una compra. Sin costo,
 * sin lote, sin tocar `product.cost` y sin repetirse.
 */
describe('StockService.sembrarMuestra / quitarMuestras', () => {
  const sedeId = new Types.ObjectId().toString();
  const user = { userId: 'u1', email: 'a@erp.local', role: 'admin', permissions: [], sedeIds: [sedeId] } as unknown as JwtUser;

  /** Servicio con repositorios en memoria; `yaHayStock` / `movReal` parten el estado. */
  function build(opts: { yaHayStock?: boolean; movReal?: boolean } = {}) {
    const productId = new Types.ObjectId().toString();
    const producto = { id: productId, _id: productId, cost: 0 };
    const fakes = crearFakesInventario();
    if (opts.yaHayStock) {
      fakes.state.items.push({ id: 'i1', _id: 'i1', productId, sedeId, qty: 5 });
    }
    if (opts.movReal) {
      fakes.state.movs.push({ type: 'entry', productId, sedeId, delta: 1 } as never);
    }
    const svc = new StockService(
      fakes.existencias,
      fakes.lotes,
      fakes.movimientos,
      fakes.transaccion,
      { getOrFail: async () => producto } as never,
      { findOrFail: async () => ({}) } as never,
      { eliminar: vi.fn() } as never,
    );
    return { svc, producto, fakes, filas: fakes.state.items, movs: fakes.state.movs, lotes: fakes.state.lotes };
  }

  it('deja un movimiento `sample` con costo 0, sin lote y sin tocar el costo del producto', async () => {
    const { svc, producto, filas, movs, lotes } = build();
    const hecho = await svc.sembrarMuestra({ productId: producto.id, sedeId, qty: 30 }, user);
    expect(hecho).toBe(true);
    expect(filas).toEqual([expect.objectContaining({ qty: 30 })]);
    expect(movs).toHaveLength(1);
    expect(movs[0]).toMatchObject({ type: 'sample', delta: 30, balanceAfter: 30, unitCost: 0 });
    expect(movs.every((m) => !((m.unitCost ?? 0) > 0))).toBe(true);
    expect(lotes).toHaveLength(0);
    expect(producto.cost).toBe(0);
  });

  it('no siembra encima de stock que ya existe', async () => {
    const { svc, producto, movs } = build({ yaHayStock: true });
    expect(await svc.sembrarMuestra({ productId: producto.id, sedeId, qty: 30 }, user)).toBe(false);
    expect(movs).toHaveLength(0);
  });

  it('quitarMuestras limpia solo lo que nunca tuvo compras ni ajustes', async () => {
    const limpio = build();
    const id = String(new Types.ObjectId());
    limpio.fakes.state.items.push({ id: 'i1', _id: 'i1', productId: id, sedeId, qty: 3 });
    expect(await limpio.svc.quitarMuestras([id])).toEqual([id]);
    expect(limpio.fakes.state.items).toHaveLength(0);

    const conCompra = build({ movReal: true });
    const conHistoria = conCompra.producto.id;
    expect(await conCompra.svc.quitarMuestras([conHistoria])).toEqual([]);
    expect(conCompra.fakes.state.items).toHaveLength(0); // no había fila que borrar
    conCompra.fakes.state.items.push({ id: 'i2', _id: 'i2', productId: conHistoria, sedeId, qty: 1 });
    expect(await conCompra.svc.quitarMuestras([conHistoria])).toEqual([]);
    expect(conCompra.fakes.state.items).toHaveLength(1);
  });

  describe('baja de la muestra al llegar la primera entrada real (valorización coherente)', () => {
    /** Estado inicial: un stock y sus movimientos de muestra ya sembrados. */
    function conEstado(opts: { qty: number; movs: { delta: number }[]; costo?: number }) {
      const productId = new Types.ObjectId().toString();
      const fakes = crearFakesInventario({
        items: [{ id: 'i1', _id: 'i1', productId, sedeId, qty: opts.qty }],
        movs: opts.movs.map((m) => ({ type: 'sample', productId, sedeId, delta: m.delta, unitCost: 0 }) as never),
      });
      const producto: any = { id: productId, _id: productId, active: true, perishable: false, trackLots: false, cost: opts.costo ?? 0 };
      // El guardado del último costo de compra pasa por el repositorio de fichas.
      const productos = {
        actualizar: vi.fn(async (_id: string, cambios: any) => Object.assign(producto, cambios)),
      };
      const svc = new StockService(
        fakes.existencias, fakes.lotes, fakes.movimientos, fakes.transaccion,
        { getOrFail: async () => producto } as never, { findOrFail: async () => ({}) } as never,
        productos as never,
      );
      const fila = fakes.state.items[0]!;
      return { svc, productId, fila, movs: fakes.state.movs as any[], producto };
    }

    it('20 de muestra + 10 comprados: queda stock 10 (no 30) y la muestra se da de baja a costo 0', async () => {
      const { svc, productId, fila, movs, producto } = conEstado({ qty: 20, movs: [{ delta: 20 }], costo: 5000 });
      await svc.entry({ productId: productId, sedeId, qty: 10, unitCost: 5000 } as never, user);
      expect(fila.qty).toBe(10);
      const baja = movs.find((m) => m.delta < 0)!;
      expect(baja).toMatchObject({ type: 'sample', delta: -20, balanceAfter: 0, unitCost: 0 });
      expect(producto.cost).toBe(5000);
    });

    it('si ya se vendió parte de la muestra, solo da de baja lo que queda', async () => {
      const { svc, productId, fila, movs } = conEstado({ qty: 12, movs: [{ delta: 20 }] });
      await svc.entry({ productId: productId, sedeId, qty: 10 } as never, user);
      expect(movs.find((m) => m.delta < 0)).toMatchObject({ delta: -12 });
      expect(fila.qty).toBe(10);
    });

    it('es de una sola vez: la segunda compra no se come stock real', async () => {
      const { svc, productId, fila } = conEstado({ qty: 20, movs: [{ delta: 20 }] });
      await svc.entry({ productId: productId, sedeId, qty: 10 } as never, user);
      await svc.entry({ productId: productId, sedeId, qty: 5 } as never, user);
      expect(fila.qty).toBe(15);
    });

    it('sin muestra no toca nada', async () => {
      const { svc, productId, fila, movs } = conEstado({ qty: 7, movs: [] });
      await svc.entry({ productId: productId, sedeId, qty: 3 } as never, user);
      expect(fila.qty).toBe(10);
      expect(movs.filter((m) => m.delta < 0)).toHaveLength(0);
    });
  });
});
