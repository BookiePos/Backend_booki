import { describe, it, expect, vi } from 'vitest';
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

import { InvoiceScanService } from './invoice-scan.service';
import { TenantContext } from '../../../shared/tenancy/tenant-context';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import type { FacturaEscaneadaData } from '../domain/factura-escaneada';
import { facturasEnMemoria } from '../testing/repositorios-en-memoria.test';

/**
 * Qué queda GUARDADO tras cada operación. El repositorio en memoria entrega
 * copias y solo escribe lo que el servicio le pide, así que un campo que el
 * servicio cambie y no mande a persistir se nota aquí (con la base de verdad
 * se perdería sin aviso).
 */
describe('InvoiceScanService · lo que se persiste', () => {
  const nuevoId = () => new Types.ObjectId().toString();
  const ctx = { businessId: 'b1', dbName: 'biz_b1', plan: 'pro' } as never;
  const sedeId = nuevoId();
  const user = {
    userId: 'u1',
    email: 'due@negocio.com',
    role: 'owner',
    permissions: [],
    sedeIds: [],
  } as unknown as JwtUser;

  function factura(extra: Partial<FacturaEscaneadaData> = {}): FacturaEscaneadaData {
    const id = nuevoId();
    return {
      id,
      _id: id,
      status: 'extracted',
      extractions: 0,
      supplierMatch: 'unknown',
      createdByEmail: 'x@y.z',
      pages: [{ imagePathname: 'facturas/b1/a.jpg', privada: true, text: 'texto' }],
      lineDecisions: [],
      appliedTo: { expenseIds: [], createdProductIds: [] },
      history: [],
      draft: {
        supplier: { name: 'Distribuidora El Sol', docNumber: '900', docType: 'NIT' },
        invoice: { number: 'F-1', issueDate: '2026-08-30', paymentTerms: 'credito' },
        lines: [{ description: 'Gaseosa', qty: 2, unitCost: 1000, ivaRate: 19, lineTotal: 2000 }],
        totals: { total: 2000 },
      },
      ...extra,
    };
  }

  function armar(semilla: FacturaEscaneadaData[]) {
    const scans = facturasEnMemoria(semilla, { copias: true });
    const lectura = {
      raw: {},
      parsed: {
        supplier: { docNumber: '900' },
        invoice: { number: 'F-9' },
        lines: [{ description: 'Arroz', qty: 1, unitCost: 500 }],
        totals: {},
      },
      model: 'm',
      ms: 3,
    };
    const extractor = { extract: vi.fn(async () => lectura), extractText: vi.fn(async () => lectura) };
    const matching = {
      matchSupplier: vi.fn(async () => ({ mode: 'matched', supplierId: nuevoId() })),
      matchLines: vi.fn(async () => [
        { lineIndex: 0, target: 'inventory', productId: nuevoId(), createProduct: false, matchedBy: 'sku' },
      ]),
      rememberAlias: vi.fn().mockResolvedValue(undefined),
    };
    const deps = {
      businesses: { consumeScan: vi.fn() },
      suppliers: { getOrFail: vi.fn(async () => ({ name: 'El Sol' })), findByDocNumber: vi.fn(async () => null), create: vi.fn(async () => ({ id: nuevoId() })) },
      products: { getOrFail: vi.fn(async () => ({ perishable: false })), create: vi.fn(async () => ({ id: nuevoId() })) },
      purchasing: {
        create: vi.fn(async () => ({ id: nuevoId() })),
        get: vi.fn(async () => ({ id: 'po', lines: [{ qtyReceived: 0 }] })),
        receive: vi.fn(),
      },
      finance: { createExpense: vi.fn(async () => ({ id: nuevoId() })) },
    };
    const service = new InvoiceScanService(
      scans as never,
      extractor as never,
      matching as never,
      { remove: vi.fn() } as never,
      deps.businesses as never,
      deps.suppliers as never,
      deps.products as never,
      deps.purchasing as never,
      deps.finance as never,
    );
    return { service, scans, deps, matching };
  }

  it('extract: guarda páginas, borrador, estado, proveedor y decisiones, y NO pisa el contador de lecturas', async () => {
    const f = factura({ status: 'uploaded', draft: undefined });
    const { service, scans } = armar([f]);

    await TenantContext.run(ctx, () => service.extract(f.id, user));

    const guardada = scans.filas.get(f.id)!;
    expect(guardada.status).toBe('extracted');
    expect(guardada.pages[0]).toMatchObject({ model: 'm' });
    expect(guardada.pages[0]!.extractedAt).toBeInstanceOf(Date);
    expect((guardada.draft as { lines: unknown[] }).lines).toHaveLength(1);
    expect(guardada.supplierMatch).toBe('matched');
    expect(guardada.supplierId).toMatch(/^[0-9a-f]{24}$/);
    expect(guardada.supplierDocNumber).toBe('900');
    expect(guardada.invoiceNumber).toBe('F-9');
    expect(guardada.lineDecisions).toHaveLength(1);
    expect(guardada.history.map((h) => h.action)).toEqual(['extracted']);
    // El +1 lo puso la operación atómica; el guardado no lo pisó con el valor viejo.
    expect(guardada.extractions).toBe(1);
  });

  it('extract fallido: guarda el estado, el error y el historial', async () => {
    const f = factura({ status: 'uploaded' });
    const { service, scans } = armar([f]);
    (service as unknown as { extractor: { extractText: unknown } }).extractor.extractText = vi
      .fn()
      .mockRejectedValue(new Error('modelo caído'));

    await expect(TenantContext.run(ctx, () => service.extract(f.id, user))).rejects.toThrow('modelo caído');

    const guardada = scans.filas.get(f.id)!;
    expect(guardada.status).toBe('failed');
    expect(guardada.error).toBe('modelo caído');
    expect(guardada.history.map((h) => h.action)).toEqual(['failed']);
  });

  it('update: guarda el borrador, la sede, el proveedor y las decisiones con su historial', async () => {
    const f = factura();
    const { service, scans } = armar([f]);
    const proveedor = nuevoId();
    const producto = nuevoId();

    await service.update(
      f.id,
      {
        supplierId: proveedor,
        sedeId,
        lineDecisions: [{ lineIndex: 0, target: 'inventory', productId: producto, createProduct: false }],
      } as never,
      user,
    );

    const guardada = scans.filas.get(f.id)!;
    expect(guardada.supplierId).toBe(proveedor);
    expect(guardada.supplierMatch).toBe('manual');
    expect(guardada.sedeId).toBe(sedeId);
    expect(guardada.lineDecisions[0]).toMatchObject({ productId: producto, matchedBy: 'manual' });
    expect(guardada.history.map((h) => h.detail)).toEqual([
      'Se cambió el proveedor',
      'Se cambió la sede de destino',
      'Se ajustó el destino de las líneas',
    ]);
  });

  it('apply: cada paso queda guardado (proveedor, producto creado, orden, gastos) y al final el estado', async () => {
    const producto = nuevoId();
    const categoria = nuevoId();
    const f = factura({
      sedeId,
      lineDecisions: [
        { lineIndex: 0, target: 'inventory', productId: producto, createProduct: false, inPurchaseUnits: false },
        { lineIndex: 1, target: 'expense', categoryId: categoria, createProduct: false, inPurchaseUnits: false },
      ],
      draft: {
        supplier: { name: 'El Sol', docNumber: '900', docType: 'NIT' },
        invoice: { number: 'F-1', issueDate: '2026-08-30', paymentTerms: 'credito' },
        lines: [
          { description: 'Gaseosa', qty: 2, unitCost: 1000, ivaRate: 19, lineTotal: 2000 },
          { description: 'Flete', lineTotal: 15000 },
        ],
        totals: { total: 17000 },
      },
    });
    const { service, scans, deps } = armar([f]);

    await TenantContext.run(ctx, () => service.apply(f.id, user));

    const guardada = scans.filas.get(f.id)!;
    expect(guardada.status).toBe('applied');
    expect(guardada.appliedTo.supplierId).toBeTruthy();
    expect(guardada.supplierId).toBe(guardada.appliedTo.supplierId);
    expect(guardada.appliedTo.purchaseOrderId).toBeTruthy();
    expect(guardada.appliedTo.expenseIds).toHaveLength(1);
    expect(guardada.history.map((h) => h.action)).toEqual(['applied']);
    expect(deps.purchasing.receive).toHaveBeenCalledOnce();
  });

  it('apply con producto nuevo: la decisión guarda el producto creado y deja de pedir crearlo', async () => {
    const f = factura({
      sedeId,
      supplierId: nuevoId(),
      lineDecisions: [
        {
          lineIndex: 0,
          target: 'inventory',
          createProduct: true,
          inPurchaseUnits: false,
          newProduct: {
            sku: 'GAS-1',
            itemType: 'product',
            name: 'Gaseosa',
            unit: 'und',
            categoryId: nuevoId(),
            cost: 1000,
            minStock: 0,
            salePrice: 1500,
            reviewed: true,
          },
        },
      ],
    });
    const { service, scans } = armar([f]);

    await TenantContext.run(ctx, () => service.apply(f.id, user));

    const guardada = scans.filas.get(f.id)!;
    expect(guardada.appliedTo.createdProductIds).toHaveLength(1);
    expect(guardada.lineDecisions[0]!.productId).toBe(guardada.appliedTo.createdProductIds[0]);
    expect(guardada.lineDecisions[0]!.createProduct).toBe(false);
  });

  it('merge: la destino queda con las dos páginas, el mayor contador y la sede de la origen; la origen se borra', async () => {
    const destino = factura({ extractions: 1, sedeId: undefined });
    const origen = factura({ extractions: 3, sedeId, pages: [{ imagePathname: 'facturas/b1/b.jpg', privada: true }] });
    const { service, scans } = armar([destino, origen]);

    await TenantContext.run(ctx, () => service.merge(destino.id, origen.id, user));

    const guardada = scans.filas.get(destino.id)!;
    expect(guardada.pages).toHaveLength(2);
    expect(guardada.extractions).toBe(3);
    expect(guardada.sedeId).toBe(sedeId);
    expect(guardada.history.map((h) => h.action)).toEqual(['merged']);
    expect(scans.filas.has(origen.id)).toBe(false);
  });

  it('split: la original pierde la página y la nueva nace con ella, la sede y el contador', async () => {
    const f = factura({
      sedeId,
      extractions: 2,
      pages: [
        { imagePathname: 'facturas/b1/a.jpg', privada: true },
        { imagePathname: 'facturas/b1/b.jpg', privada: true },
      ],
    });
    const { service, scans } = armar([f]);

    const nueva = await service.split(f.id, 1, user);

    expect(scans.filas.get(f.id)!.pages.map((p) => p.imagePathname)).toEqual(['facturas/b1/a.jpg']);
    expect(scans.filas.get(f.id)!.history.map((h) => h.action)).toEqual(['split']);
    expect(nueva.pages.map((p) => p.imagePathname)).toEqual(['facturas/b1/b.jpg']);
    expect(nueva.sedeId).toBe(sedeId);
    expect(nueva.extractions).toBe(2);
  });

  it('discard: queda descartada con su historial', async () => {
    const f = factura();
    const { service, scans } = armar([f]);

    await service.discard(f.id, user);

    const guardada = scans.filas.get(f.id)!;
    expect(guardada.status).toBe('discarded');
    expect(guardada.history.map((h) => h.action)).toEqual(['discarded']);
  });
});
