import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { saleLines, saleReturns, sales } from '../../../sales/infrastructure/postgres/sales.schema';
import { VentasReportePgRepository } from './ventas-reporte.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const S1 = '5a5a5a5a5a5a5a5a5a5a5a5a';
const S2 = '5b5b5b5b5b5b5b5b5b5b5b5b';
const P1 = '111111111111111111111111'; // Café
const P2 = '222222222222222222222222'; // Pan
const P3 = '333333333333333333333333'; // Jugo

/**
 * Las cifras de estos casos están calculadas a mano (ver el comentario de cada
 * venta); el repositorio Mongo calcula lo mismo con `$facet` (`by-method.pipeline.ts`
 * y `retornos.facet.ts`).
 */
describe('VentasReportePgRepository', () => {
  let base: BasePrueba;
  let repo: VentasReportePgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new VentasReportePgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  let n = 0;
  type LineaSembrada = { productId: string; name: string; qty: number; lineTotal: number; discountAmount?: number };
  async function venta(
    o: {
      sedeId: string;
      createdAt: string;
      total: number;
      taxTotal?: number;
      tip?: number;
      deliveryFee?: number;
      status?: string;
      payment?: { method: string };
      payments?: { method: string; amount: number }[];
      lines?: LineaSembrada[];
    },
    empresa = A,
  ) {
    const id = `${String(++n).padStart(24, '0')}`;
    await base.db.insert(sales).values({
      id,
      businessId: empresa,
      saleNumber: `FV-${n}`,
      sedeId: o.sedeId,
      cashierId: 'u1',
      cashierEmail: 'a@b.co',
      status: o.status ?? 'completed',
      subtotal: o.total,
      total: o.total,
      taxTotal: o.taxTotal ?? 0,
      tip: o.tip ?? 0,
      deliveryFee: o.deliveryFee ?? 0,
      payment: (o.payment ?? { method: 'cash' }) as never,
      payments: (o.payments ?? null) as never,
      createdAt: new Date(o.createdAt),
    });
    for (const [i, l] of (o.lines ?? []).entries()) {
      await base.db.insert(saleLines).values({
        id: `ff${String(++n).padStart(22, "0")}`,
        businessId: empresa,
        saleId: id,
        position: i,
        productId: l.productId,
        sku: l.productId.slice(0, 3),
        name: l.name,
        unit: 'und',
        qty: l.qty,
        unitPrice: l.lineTotal / l.qty,
        lineTotal: l.lineTotal,
        discountAmount: l.discountAmount ?? 0,
      });
    }
  }
  async function devolucion(
    o: {
      sedeId: string;
      createdAt: string;
      refundTotal: number;
      refundTax?: number;
      refundMethod: string;
      reason?: string;
      lines: { productId: string; name: string; qty: number; refund: number }[];
    },
    empresa = A,
  ) {
    await base.db.insert(saleReturns).values({
      id: `${String(++n).padStart(24, '0')}`,
      businessId: empresa,
      saleId: '999999999999999999999999',
      saleNumber: 'FV-x',
      sedeId: o.sedeId,
      lines: o.lines.map((l) => ({ ...l, sku: 'x', refundTax: 0 })) as never,
      reason: o.reason ?? null,
      refundMethod: o.refundMethod,
      refundTotal: o.refundTotal,
      refundTax: o.refundTax ?? 0,
      userId: 'u1',
      userEmail: 'a@b.co',
      createdAt: new Date(o.createdAt),
    });
  }

  /** Datos del caso principal. Las horas de Bogotá son UTC-5. */
  async function sembrar() {
    // V1: S1, 10 de dic 10:00 Bogotá. Efectivo. Café 2 x 6.000 con 500 de descuento, Pan 4.000.
    await venta({
      sedeId: S1,
      createdAt: '2026-12-10T15:00:00Z',
      total: 10000,
      taxTotal: 1600,
      payment: { method: 'cash' },
      lines: [
        { productId: P1, name: 'Café', qty: 2, lineTotal: 6000, discountAmount: 500 },
        { productId: P2, name: 'Pan', qty: 1, lineTotal: 4000 },
      ],
    });
    // V2: S1, 10 de dic 22:00 Bogotá (11T03:00Z). Mixto: 7.000 efectivo + 15.000 tarjeta; propina 2.000 => cobrado 22.000.
    await venta({
      sedeId: S1,
      createdAt: '2026-12-11T03:00:00Z',
      total: 20000,
      taxTotal: 3000,
      tip: 2000,
      payment: { method: 'cash' },
      payments: [
        { method: 'cash', amount: 7000 },
        { method: 'card', amount: 15000 },
      ],
      lines: [
        { productId: P1, name: 'Café', qty: 1, lineTotal: 3000 },
        { productId: P3, name: 'Jugo', qty: 2, lineTotal: 16500 },
      ],
    });
    // V4: anulada, no cuenta.
    await venta({
      sedeId: S1,
      createdAt: '2026-12-10T16:00:00Z',
      total: 99999,
      status: 'voided',
      lines: [{ productId: P1, name: 'Café', qty: 9, lineTotal: 99999 }],
    });
    // V5: S1, 12 de dic 07:00 Bogotá. Transferencia, domicilio 3.000 => cobrado 11.000, ingreso 8.000.
    await venta({
      sedeId: S1,
      createdAt: '2026-12-12T12:00:00Z',
      total: 8000,
      deliveryFee: 3000,
      payment: { method: 'transfer' },
      lines: [{ productId: P2, name: 'Pan', qty: 2, lineTotal: 8000 }],
    });
    // V6: S2, 11 de dic 20:00 Bogotá (12T01:00Z). Efectivo.
    await venta({
      sedeId: S2,
      createdAt: '2026-12-12T01:00:00Z',
      total: 5000,
      payment: { method: 'cash' },
      lines: [{ productId: P2, name: 'Pan', qty: 3, lineTotal: 5000 }],
    });
    // Devoluciones (cuentan el día que ocurren, sin filtro de estado).
    await devolucion({ sedeId: S1, createdAt: '2026-12-12T20:00:00Z', refundTotal: 3000, refundTax: 480, refundMethod: 'cash', reason: 'defecto', lines: [{ productId: P1, name: 'Café', qty: 1, refund: 2750 }] });
    await devolucion({ sedeId: S2, createdAt: '2026-12-12T22:00:00Z', refundTotal: 1000, refundMethod: 'card', reason: 'defecto', lines: [{ productId: P3, name: 'Jugo', qty: 1, refund: 1000 }] });
    await devolucion({ sedeId: S1, createdAt: '2026-12-13T02:00:00Z', refundTotal: 500, refundMethod: 'cash', lines: [{ productId: P1, name: 'Café', qty: 1, refund: 500 }] });
    await devolucion({ sedeId: S1, createdAt: '2026-12-10T16:00:00Z', refundTotal: 1500, refundTax: 240, refundMethod: 'card', reason: 'cambio', lines: [{ productId: P2, name: 'Pan', qty: 1, refund: 1500 }] });
  }

  it('ventas completadas, todas las sedes: días de Colombia, horas, sedes, totales y top de productos', async () => {
    await sembrar();
    const { ventas } = await en(A, () => repo.agregados({ sedeIds: null }));
    // V2 se vendió el 10 a las 22:00 en Bogotá aunque en UTC ya era el 11.
    expect(ventas!.days).toEqual([
      { _id: '2026-12-10', revenue: 30000, tax: 4600, tickets: 2 },
      { _id: '2026-12-11', revenue: 5000, tax: 0, tickets: 1 },
      { _id: '2026-12-12', revenue: 8000, tax: 0, tickets: 1 },
    ]);
    expect(ventas!.hours).toEqual([
      { _id: 7, revenue: 8000, tickets: 1 },
      { _id: 10, revenue: 10000, tickets: 1 },
      { _id: 20, revenue: 5000, tickets: 1 },
      { _id: 22, revenue: 20000, tickets: 1 },
    ]);
    expect(ventas!.bySede).toEqual([
      { _id: S1, revenue: 38000, tickets: 3 },
      { _id: S2, revenue: 5000, tickets: 1 },
    ]);
    expect(ventas!.totals).toEqual([{ revenue: 43000, tax: 4600, tickets: 4 }]);
    // Neto del descuento de línea: Café 6.000 - 500 + 3.000 = 8.500; la anulada no entra.
    expect(ventas!.topProducts).toEqual([
      { _id: P2, name: 'Pan', qty: 6, revenue: 17000 },
      { _id: P3, name: 'Jugo', qty: 2, revenue: 16500 },
      { _id: P1, name: 'Café', qty: 3, revenue: 8500 },
    ]);
  });

  it('por medio de pago: el cobro mixto reparte el ingreso en proporción y se redondea al sumar', async () => {
    await sembrar();
    const { ventas } = await en(A, () => repo.agregados({ sedeIds: null }));
    // Efectivo: 10.000 + 20.000 x 7.000/22.000 (6.363,63…) + 5.000 = 21.363,63… => 21.364; cobrado 10.000 + 7.000 + 5.000.
    // Tarjeta: 20.000 x 15.000/22.000 = 13.636,36… => 13.636; cobrado 15.000.
    // Transferencia: ingreso 8.000, cobrado 8.000 + domicilio 3.000. La suma de ingresos (43.000) cuadra con los totales.
    expect(ventas!.byMethod).toEqual([
      { _id: 'cash', revenue: 21364, collected: 22000, tickets: 3 },
      { _id: 'card', revenue: 13636, collected: 15000, tickets: 1 },
      { _id: 'transfer', revenue: 8000, collected: 11000, tickets: 1 },
    ]);
    expect(ventas!.byMethod.reduce((s, m) => s + m.revenue, 0)).toBe(43000);
  });

  it('el redondeo de byMethod es «mitad al par» como el $round de Mongo, no «mitad hacia arriba»', async () => {
    // total 1.001 con propina 1.001 (cobrado 2.002), mitad y mitad: 1.001 x 1.001/2.002 = 500,5 por medio.
    await venta({
      sedeId: S1,
      createdAt: '2026-12-10T15:00:00Z',
      total: 1001,
      tip: 1001,
      payments: [
        { method: 'cash', amount: 1001 },
        { method: 'card', amount: 1001 },
      ],
    });
    // total 3.003 con propina 3.003, mitad y mitad: 1.501,5 por medio.
    await venta({
      sedeId: S1,
      createdAt: '2026-12-10T15:00:00Z',
      total: 3003,
      tip: 3003,
      payments: [
        { method: 'nequi', amount: 3003 },
        { method: 'daviplata', amount: 3003 },
      ],
    });
    const { ventas } = await en(A, () => repo.agregados({ sedeIds: null }));
    const por = Object.fromEntries(ventas!.byMethod.map((m) => [m._id, m.revenue]));
    expect(por).toEqual({ cash: 500, card: 500, nequi: 1502, daviplata: 1502 }); // 500,5 -> 500 y 1.501,5 -> 1.502
  });

  it('devoluciones: por día en que ocurren, sede, medio, motivo (sin motivo = null), producto y totales', async () => {
    await sembrar();
    const { retornos } = await en(A, () => repo.agregados({ sedeIds: null }));
    // La del 13 a las 02:00Z es del 12 en Bogotá.
    expect(retornos!.days).toEqual([
      { _id: '2026-12-10', amount: 1500, tax: 240, count: 1 },
      { _id: '2026-12-12', amount: 4500, tax: 480, count: 3 },
    ]);
    expect(retornos!.bySede).toEqual([
      { _id: S1, amount: 5000, count: 3 },
      { _id: S2, amount: 1000, count: 1 },
    ]);
    expect(retornos!.byMethod).toEqual([
      { _id: 'cash', amount: 3500, count: 2 },
      { _id: 'card', amount: 2500, count: 2 },
    ]);
    expect(retornos!.byReason).toEqual([
      { _id: 'defecto', amount: 4000, count: 2 },
      { _id: 'cambio', amount: 1500, count: 1 },
      { _id: null, amount: 500, count: 1 },
    ]);
    expect(retornos!.products).toEqual([
      { _id: P1, name: 'Café', qty: 2, refund: 3250 },
      { _id: P2, name: 'Pan', qty: 1, refund: 1500 },
      { _id: P3, name: 'Jugo', qty: 1, refund: 1000 },
    ]);
    expect(retornos!.totals).toEqual([{ amount: 6000, tax: 720, count: 4 }]);
  });

  it('filtra por sedes (ventas y devoluciones con la misma regla); una lista vacía no deja pasar nada', async () => {
    await sembrar();
    const { ventas, retornos } = await en(A, () => repo.agregados({ sedeIds: [S2] }));
    expect(ventas!.totals).toEqual([{ revenue: 5000, tax: 0, tickets: 1 }]);
    expect(ventas!.byMethod).toEqual([{ _id: 'cash', revenue: 5000, collected: 5000, tickets: 1 }]);
    expect(retornos!.totals).toEqual([{ amount: 1000, tax: 0, count: 1 }]);
    const vacio = await en(A, () => repo.agregados({ sedeIds: [] }));
    expect(vacio.ventas!.totals).toEqual([]);
    expect(vacio.retornos!.totals).toEqual([]);
  });

  it('filtra por rango de fechas (día de Colombia) igual para ventas y devoluciones', async () => {
    await sembrar();
    const desde = new Date('2026-12-11T00:00:00-05:00');
    const hasta = new Date('2026-12-11T23:59:59.999-05:00');
    const { ventas, retornos } = await en(A, () => repo.agregados({ sedeIds: null, desde, hasta }));
    expect(ventas!.days).toEqual([{ _id: '2026-12-11', revenue: 5000, tax: 0, tickets: 1 }]);
    expect(retornos!.days).toEqual([]);
    const solo12 = await en(A, () => repo.agregados({ sedeIds: null, desde: new Date('2026-12-12T00:00:00-05:00') }));
    expect(solo12.ventas!.totals).toEqual([{ revenue: 8000, tax: 0, tickets: 1 }]);
    expect(solo12.retornos!.totals).toEqual([{ amount: 4500, tax: 480, count: 3 }]);
  });

  it('sin datos: un documento con arreglos vacíos, como el $facet; y otra empresa no ve nada', async () => {
    const vacio = await en(A, () => repo.agregados({ sedeIds: null }));
    expect(vacio.ventas).toEqual({ days: [], hours: [], byMethod: [], bySede: [], topProducts: [], totals: [] });
    expect(vacio.retornos).toEqual({ days: [], bySede: [], byMethod: [], byReason: [], products: [], totals: [] });
    await sembrar();
    const otra = await en(B, () => repo.agregados({ sedeIds: null }));
    expect(otra.ventas!.totals).toEqual([]);
    expect(otra.retornos!.totals).toEqual([]);
  });

  it('un medio sin nombre agrupa aparte (null) y el cobro sin partes toma todo lo cobrado', async () => {
    await venta({ sedeId: S1, createdAt: '2026-12-10T15:00:00Z', total: 100, tip: 20, payment: {} as never });
    const { ventas } = await en(A, () => repo.agregados({ sedeIds: null }));
    expect(ventas!.byMethod).toEqual([{ _id: null, revenue: 100, collected: 120, tickets: 1 }]);
  });
});
