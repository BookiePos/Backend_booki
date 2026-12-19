import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';

vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: { createForClass: () => ({ index: () => undefined, pre: () => undefined }) },
  };
});

import { VentasReporteMongoRepository } from './ventas-reporte.mongo-repository';

const S1 = '64b0000000000000000000a1';
const S2 = '64b0000000000000000000a2';

function armar(ventas: unknown[] = [], retornos: unknown[] = []) {
  const sales: any = { aggregate: vi.fn(() => ({ exec: async () => ventas })) };
  const saleReturns: any = { aggregate: vi.fn(() => ({ exec: async () => retornos })) };
  return { sales, saleReturns, repo: new VentasReporteMongoRepository(sales, saleReturns) };
}

describe('VentasReporteMongoRepository', () => {
  it('filtra a las sedes como ObjectId; las devoluciones con la misma sede y sin status', async () => {
    const { sales, saleReturns, repo } = armar();
    await repo.agregados({ sedeIds: [S1, S2] });

    const match = sales.aggregate.mock.calls[0][0][0].$match;
    expect(match.status).toBe('completed');
    expect(match.sedeId.$in.every((v: unknown) => v instanceof Types.ObjectId)).toBe(true);
    expect(match.sedeId.$in.map(String)).toEqual([S1, S2]);
    const ret = saleReturns.aggregate.mock.calls[0][0][0].$match;
    expect(ret.sedeId.$in.map(String)).toEqual([S1, S2]);
    expect(ret).not.toHaveProperty('status');
  });

  it('sin sedes ni fechas no lleva filtro de sede ni de fecha', async () => {
    const { sales, repo } = armar();
    await repo.agregados({ sedeIds: null });
    const match = sales.aggregate.mock.calls[0][0][0].$match;
    expect(match).toEqual({ status: 'completed' });
  });

  it('ventas y devoluciones usan el mismo rango de fechas', async () => {
    const { sales, saleReturns, repo } = armar();
    const desde = new Date('2026-03-01T05:00:00.000Z');
    const hasta = new Date('2026-04-01T04:59:59.999Z');
    await repo.agregados({ sedeIds: null, desde, hasta });
    const v = sales.aggregate.mock.calls[0][0][0].$match;
    const d = saleReturns.aggregate.mock.calls[0][0][0].$match;
    expect(v.createdAt).toEqual({ $gte: desde, $lte: hasta });
    expect(d.createdAt).toEqual(v.createdAt);
  });

  it('el top de productos va neto del descuento de línea, como el reembolso', async () => {
    const { sales, repo } = armar();
    await repo.agregados({ sedeIds: null });
    const facet = sales.aggregate.mock.calls[0][0][1].$facet;
    const group = facet.topProducts.find((st: any) => st.$group).$group;
    expect(group.revenue).toEqual({
      $sum: { $subtract: ['$lines.lineTotal', { $ifNull: ['$lines.discountAmount', 0] }] },
    });
  });

  it('las referencias de sede y producto salen como cadena', async () => {
    const sede = new Types.ObjectId(S1);
    const prod = new Types.ObjectId();
    const { repo } = armar(
      [{ days: [], hours: [], byMethod: [], bySede: [{ _id: sede, revenue: 1, tickets: 1 }], topProducts: [{ _id: prod, name: 'Pan', qty: 1, revenue: 1 }], totals: [] }],
      [{ days: [], byMethod: [], byReason: [], bySede: [{ _id: sede, amount: 1, count: 1 }], products: [{ _id: prod, name: 'Pan', qty: 1, refund: 1 }], totals: [] }],
    );
    const r = await repo.agregados({ sedeIds: null });
    expect(r.ventas!.bySede[0]!._id).toBe(S1);
    expect(r.ventas!.topProducts[0]!._id).toBe(String(prod));
    expect(r.retornos!.bySede[0]!._id).toBe(S1);
    expect(r.retornos!.products[0]!._id).toBe(String(prod));
  });

  it('sin filas devuelve undefined en cada agregado', async () => {
    const { repo } = armar();
    expect(await repo.agregados({ sedeIds: null })).toEqual({ ventas: undefined, retornos: undefined });
  });
});
