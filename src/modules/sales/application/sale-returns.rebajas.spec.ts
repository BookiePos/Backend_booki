import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';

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

// La transmisión va detrás de la respuesta: aquí se captura para esperarla.
const enSegundoPlano: Promise<unknown>[] = [];
vi.mock('@vercel/functions', () => ({
  waitUntil: (p: Promise<unknown>) => void enSegundoPlano.push(p),
}));

import { SaleReturnsService } from './sale-returns.service';
import { NotaFiscalVentaService } from './nota-fiscal-venta.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { devolucionesEnMemoria } from '../testing/repositorios-en-memoria.test';

/**
 * La devolución con su nota fiscal (Fase 6B): la nota lleva los MISMOS
 * valores que el libro, se emite antes de mover nada (si falla no se mueve
 * nada), se transmite detrás sin bloquear la caja, el reintento con la misma
 * llave no duplica nada, y en una venta fiada baja la cartera en vez de sacar
 * plata.
 */
describe('SaleReturnsService · rebaja posterior (Fase 6C)', () => {
  const nuevoId = () => new Types.ObjectId().toString();
  const sedeId = nuevoId();
  const saleId = nuevoId();
  const HAMB = nuevoId();
  const GAS = nuevoId();
  const user = {
    userId: 'u1',
    email: 'cajero@bookipos.local',
    role: 'cashier',
    sedeIds: [sedeId],
    permissions: [],
  } as unknown as JwtUser;

  /** 3 hamburguesas con INC ($30.000) y 2 gaseosas con IVA ($10.000). */
  function venta(o: Record<string, unknown> = {}) {
    return {
      id: saleId,
      _id: saleId,
      saleNumber: 'FV-000123',
      sedeId: { _id: sedeId },
      status: 'completed',
      payment: { method: 'cash' },
      lines: [
        { productId: HAMB, sku: 'H1', name: 'Hamburguesa', qty: 3, taxKind: 'inc', taxBase: 27_778, taxAmount: 2_222 },
        { productId: GAS, sku: 'G1', name: 'Gaseosa', qty: 2, taxKind: 'iva', taxBase: 8_403, taxAmount: 1_597 },
      ],
      components: [
        { productId: HAMB, qty: 3, cost: 12_000, consumedLots: [] },
        { productId: GAS, qty: 2, cost: 4_000, consumedLots: [] },
      ],
      ...o,
    };
  }

  let service: SaleReturnsService;
  let registros: any[];
  let model: ReturnType<typeof devolucionesEnMemoria>;
  let stock: any;
  let caja: any;
  let ledger: any;
  let receivables: any;
  let cxc: any;
  let puerto: any;
  let orden: string[];
  let asignadas: any[];
  let sinRef: any;
  let saldoFavor: any;

  function build(sale: any = venta(), conNotas = true) {
    model = devolucionesEnMemoria();
    registros = model.filas as any[];
    orden = [];
    asignadas = [];
    sinRef = { listarConAsignacionA: vi.fn(async () => asignadas) };
    saldoFavor = { abonar: vi.fn(async () => void orden.push('saldo')) };
    stock = {
      reverseSale: vi.fn(async () => void orden.push('stock')),
      adjust: vi.fn(async () => undefined),
    };
    caja = { movement: vi.fn(async () => void orden.push('caja')) };
    ledger = { postSaleReturn: vi.fn(async () => void orden.push('libro')) };
    cxc = null;
    receivables = {
      buscarNoAnuladaDeVenta: vi.fn(async () => cxc),
      // Baja condicionada a lo leído, como la operación atómica de Mongo.
      descontar: vi.fn(async (cuenta: any, ajuste: any, estado: string) => {
        if (!cxc) return null;
        if (cuenta.amount !== cxc.amount || cuenta.paidAmount !== cxc.paidAmount) return null;
        cxc = { ...cxc, amount: cxc.amount - ajuste.amount, status: estado, ajustes: [...(cxc.ajustes ?? []), ajuste] };
        orden.push('cartera');
        return cxc;
      }),
      revertirAjuste: vi.fn(async (_donde: unknown, _returnId: string, abono: number) => {
        if (!cxc) return null;
        cxc = { ...cxc, amount: cxc.amount + abono };
        return cxc;
      }),
      fijarEstado: vi.fn(async (_id: string, estado: string) => {
        if (cxc) cxc = { ...cxc, status: estado };
      }),
    };
    puerto = {
      emitirNota: vi.fn(async (s: any) => {
        orden.push('nota');
        return {
          estado: 'emitida',
          documentoId: 'nota-1',
          fullNumber: 'NC1',
          referenceType: 'invoice',
          concepto: s.concepto,
          dianStatus: 'draft',
        };
      }),
      transmitir: vi.fn(async () => undefined),
    };
    const notas = new NotaFiscalVentaService({ get: () => puerto } as never);
    service = new SaleReturnsService(
      model,
      { getOrFail: vi.fn(async () => sale) } as never,
      stock as never,
      {
        loadSellableOrFail: vi.fn(async (id: string) => ({ _id: id })),
        componentsOf: vi.fn((p: { _id: string }, qty: number) => [{ productId: String(p._id), qty }]),
      } as never,
      caja as never,
      ledger as never,
      receivables as never,
      conNotas ? notas : undefined,
      sinRef as never,
      saldoFavor as never,
    );
  }

  const devolucion = (extra: Record<string, unknown> = {}) =>
    ({
      lines: [{ productId: HAMB, qty: 1 }, { productId: GAS, qty: 1 }],
      reason: 'defectuoso',
      restock: 'inventory',
      refundMethod: 'cash',
      ...extra,
    }) as never;

  const rebaja = (extra: Record<string, unknown> = {}) =>
    ({
      concepto: '3',
      amount: 4_000,
      refundMethod: 'cash',
      reason: 'Queja del servicio',
      idempotencyKey: 'rebaja-0001',
      ...extra,
    }) as never;

  beforeEach(() => {
    enSegundoPlano.length = 0;
  });

  it('reparte el total por lo pagado de cada producto, con su impuesto, y no mueve stock', async () => {
    build();
    const r: any = await service.createRebaja(saleId.toString(), rebaja(), user);
    expect(r.kind).toBe('rebaja');
    expect(r.refundTotal).toBe(4_000);
    // $30.000 de hamburguesa y $10.000 de gaseosa → $3.000 y $1.000.
    const [h, g] = r.lines;
    expect([h.refund, g.refund]).toEqual([3_000, 1_000]);
    expect(h.refundTax).toBe(222); // 3.000 × 2.222 / 30.000
    expect(g.refundTax).toBe(160); // 1.000 × 1.597 / 10.000
    expect(h.qty).toBe(0);
    expect(stock.reverseSale).not.toHaveBeenCalled();
    expect(orden).toEqual(['nota', 'caja', 'libro']);
    expect(r.estado).toBe('completa');
  });

  it('la nota lleva el concepto, el origen propio y los valores del libro', async () => {
    build();
    const r: any = await service.createRebaja(saleId.toString(), rebaja({ concepto: '5' }), user);
    const [s] = puerto.emitirNota.mock.calls[0];
    expect(s.origen).toBe(`rebaja:${String(r._id)}`);
    expect(s.concepto).toBe('5');
    expect(s.propina).toBeUndefined();
    expect(s.lineas.map((l: any) => [l.valor, l.impuesto, l.qty])).toEqual([
      [3_000, 222, 0],
      [1_000, 160, 0],
    ]);
    const asiento = ledger.postSaleReturn.mock.calls[0][0];
    expect(asiento).toMatchObject({ refundTotal: 4_000, tax: 160, consumptionTax: 222, cogs: 0, tip: 0, refundMethod: 'cash' });
    expect(asiento.memo).toMatch(/Rebaja posterior/);
  });

  it('saldo a favor: no toca la caja y el asiento va con credit_note (2805)', async () => {
    const CLIENTE = nuevoId();
    build(venta({ customerId: CLIENTE, customer: { name: 'Ana' } }));
    const r: any = await service.createRebaja(saleId.toString(), rebaja({ refundMethod: 'credit_note' }), user);
    expect(caja.movement).not.toHaveBeenCalled();
    // Fase 6C: el tercero recibe el abono antes del asiento que acredita la 2805.
    expect(orden).toEqual(['nota', 'saldo', 'libro']);
    expect(saldoFavor.abonar).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: CLIENTE, amount: 4_000, sourceType: 'sale_return', sourceId: String(r._id) }),
    );
    expect(ledger.postSaleReturn.mock.calls[0][0].refundMethod).toBe('credit_note');
  });

  it('a favor sin cliente en la venta: 400 «identifica al cliente o devuelve en efectivo/transferencia»', async () => {
    build();
    await expect(
      service.createRebaja(saleId.toString(), rebaja({ refundMethod: 'credit_note' }), user),
    ).rejects.toThrow(/identifica al cliente o devuelve en efectivo\/transferencia/);
    await expect(
      service.create(saleId.toString(), devolucion({ refundMethod: 'none' }), user),
    ).rejects.toThrow(/identifica al cliente/);
    expect(registros).toHaveLength(0);
  });

  it('venta pagada en parte con saldo a favor: esa parte vuelve a la 2805 y al saldo, nunca en efectivo', async () => {
    const CLIENTE = nuevoId();
    // $40.000: $10.000 con saldo a favor y $30.000 en efectivo.
    build(
      venta({
        customerId: CLIENTE,
        total: 40_000,
        payments: [
          { method: 'saldo_favor', amount: 10_000 },
          { method: 'cash', amount: 30_000 },
        ],
      }),
    );
    // Devuelve $15.000 en efectivo: $10.000 vuelven al saldo y solo $5.000 salen del cajón.
    const d: any = await service.create(saleId.toString(), devolucion(), user);
    expect(d.aSaldoFavor).toBe(10_000);
    expect(caja.movement.mock.calls[0][0].amount).toBe(5_000);
    expect(saldoFavor.abonar).toHaveBeenCalledWith(expect.objectContaining({ customerId: CLIENTE, amount: 10_000 }));
    expect(ledger.postSaleReturn.mock.calls[0][0]).toMatchObject({ refundTotal: 15_000, toCustomerCredit: 10_000 });
    // Una rebaja después: el saldo pagado ya volvió entero, todo sale por el medio.
    const r: any = await service.createRebaja(saleId.toString(), rebaja({ amount: 1_000 }), user);
    expect(r.aSaldoFavor).toBe(0);
    expect(caja.movement.mock.calls[1][0].amount).toBe(1_000);
  });

  it('en efectivo no abona saldo a favor', async () => {
    build();
    await service.createRebaja(saleId.toString(), rebaja(), user);
    expect(saldoFavor.abonar).not.toHaveBeenCalled();
  });

  it('devolución a favor de una venta fiada sin tercero en la venta: el tercero sale de la CxC y solo el excedente', async () => {
    build(venta({ payment: { method: 'credit' } }));
    const CLIENTE = nuevoId();
    cxc = { id: String(new Types.ObjectId()), customerId: CLIENTE, amount: 40_000, paidAmount: 38_000, status: 'partial' };
    await service.create(saleId.toString(), devolucion({ refundMethod: 'credit_note' }), user);
    // Devuelve $15.000: $2.000 bajan la CxC y $13.000 quedan a favor.
    expect(saldoFavor.abonar).toHaveBeenCalledWith(expect.objectContaining({ customerId: CLIENTE, amount: 13_000 }));
  });

  it('venta fiada: baja primero la CxC y solo el resto sale por el medio', async () => {
    build(venta({ payment: { method: 'credit' } }));
    cxc = { id: String(new Types.ObjectId()), amount: 40_000, paidAmount: 38_000, status: 'partial' };
    const r: any = await service.createRebaja(saleId.toString(), rebaja(), user);
    expect(r.abonoCartera).toBe(2_000);
    expect(caja.movement.mock.calls[0][0].amount).toBe(2_000);
    expect(ledger.postSaleReturn.mock.calls[0][0].toReceivable).toBe(2_000);
  });

  it('el tope es lo pagado menos lo devuelto y lo rebajado: 400 si pasa', async () => {
    build();
    await service.createRebaja(saleId.toString(), rebaja({ amount: 30_000 }), user);
    await expect(
      service.createRebaja(saleId.toString(), rebaja({ amount: 10_001, idempotencyKey: 'rebaja-0002' }), user),
    ).rejects.toThrow(/pasa de lo que queda/);
  });

  it('después de una rebaja, la devolución total devuelve solo lo que queda', async () => {
    build();
    await service.createRebaja(
      saleId.toString(),
      rebaja({ amount: undefined, lines: [{ productId: HAMB, amount: 6_000 }] }),
      user,
    );
    const d: any = await service.create(
      saleId.toString(),
      devolucion({ lines: [{ productId: HAMB, qty: 3 }] }),
      user,
    );
    // Pagó $30.000, se le rebajaron $6.000: vuelven $24.000, no $30.000.
    expect(d.refundTotal).toBe(24_000);
    const rebajado = registros.find((x) => x.kind === 'rebaja').lines[0].refundTax;
    expect(d.lines[0].refundTax + rebajado).toBe(2_222);
  });

  it('tope cruzado: lo que una nota sin referencia asignó a la venta ya no se puede rebajar ni devolver', async () => {
    build();
    asignadas = [{ asignaciones: [{ saleId, productId: HAMB, amount: 6_000, tax: 444 }] }];
    await expect(
      service.createRebaja(
        saleId.toString(),
        rebaja({ amount: undefined, lines: [{ productId: HAMB, amount: 24_001 }] }),
        user,
      ),
    ).rejects.toThrow(/pasa de lo que queda/);
    // Y la devolución total de las hamburguesas devuelve lo pagado menos lo asignado.
    const d: any = await service.create(
      saleId.toString(),
      devolucion({ lines: [{ productId: HAMB, qty: 3 }] }),
      user,
    );
    expect(d.refundTotal).toBe(24_000);
    expect(d.lines[0].refundTax).toBe(1_778);
  });

  it('el reintento con la misma llave no rebaja dos veces; con otra carga es 409', async () => {
    build();
    const a: any = await service.createRebaja(saleId.toString(), rebaja(), user);
    const b: any = await service.createRebaja(saleId.toString(), rebaja(), user);
    expect(String(b._id)).toBe(String(a._id));
    expect(caja.movement).toHaveBeenCalledTimes(1);
    await expect(service.createRebaja(saleId.toString(), rebaja({ amount: 5_000 }), user)).rejects.toBeInstanceOf(
      ConflictException,
    );
    // Una devolución con la llave de una rebaja tampoco pasa.
    await expect(
      service.create(saleId.toString(), devolucion({ idempotencyKey: 'rebaja-0001' }), user),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('si la nota falla, la rebaja se retira entera y no mueve caja ni libro', async () => {
    build();
    puerto.emitirNota.mockRejectedValueOnce(new ConflictException('tope'));
    await expect(service.createRebaja(saleId.toString(), rebaja(), user)).rejects.toThrow('tope');
    expect(registros).toHaveLength(0);
    expect(caja.movement).not.toHaveBeenCalled();
    expect(ledger.postSaleReturn).not.toHaveBeenCalled();
  });

  it('venta anulada, de plataforma o fiada a empleado: no admite rebaja', async () => {
    build(venta({ status: 'void' }));
    await expect(service.createRebaja(saleId.toString(), rebaja(), user)).rejects.toThrow(/anulada/);
    build(venta({ platform: { code: 'rappi' } }));
    await expect(service.createRebaja(saleId.toString(), rebaja(), user)).rejects.toThrow(/plataforma/);
    build(venta({ payment: { method: 'credit' } }));
    cxc = null;
    await expect(service.createRebaja(saleId.toString(), rebaja(), user)).rejects.toThrow(/empleado/);
  });
});
