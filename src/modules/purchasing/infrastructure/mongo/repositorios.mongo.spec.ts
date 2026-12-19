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

import { OrdenCompraMongoRepository } from './orden-compra.mongo-repository';

const id = () => new Types.ObjectId();
const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const consulta = <T>(valor: T) => {
  const c: any = { exec: () => Promise.resolve(valor) };
  for (const m of ['select', 'sort', 'populate', 'limit']) c[m] = vi.fn(() => c);
  return c;
};
const doc = <T extends object>(campos: T) => ({
  ...campos,
  toObject: () => ({ ...campos }),
  save: vi.fn(async () => undefined),
});
const esOid = (v: unknown, esperado: Types.ObjectId) => v instanceof Types.ObjectId && v.equals(esperado);

describe('OrdenCompraMongoRepository · tipos guardados', () => {
  const sede = id();
  const proveedor = id();
  const producto = id();

  it('crear guarda sede, proveedor y producto de cada renglón como ObjectId', async () => {
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };

    const r = await new OrdenCompraMongoRepository(model).crear({
      number: 'OC-000001',
      sedeId: sede.toString(),
      supplierId: proveedor.toString(),
      supplierName: 'Molinos',
      status: 'draft',
      issueDate: '2026-10-13',
      lines: [
        { productId: producto.toString(), description: 'Harina', qty: 1, qtyReceived: 0, unitCost: 10, inPurchaseUnits: false, subtotal: 10, taxAmount: 0 },
        { description: 'Flete', qty: 1, qtyReceived: 0, unitCost: 5, inPurchaseUnits: false, subtotal: 5, taxAmount: 0 },
      ],
      subtotal: 15,
      taxAmount: 0,
      total: 15,
      createdByEmail: 'a@b.c',
    });

    const g = model.create.mock.calls[0][0];
    expect(esOid(g.sedeId, sede)).toBe(true);
    expect(esOid(g.supplierId, proveedor)).toBe(true);
    expect(esOid(g.lines[0].productId, producto)).toBe(true);
    // El renglón libre no inventa una referencia.
    expect(g.lines[1].productId).toBeUndefined();
    // Hacia fuera, todo en cadenas.
    expect(r.sedeId).toBe(sede.toString());
    expect(r.lines[0]!.productId).toBe(producto.toString());
    expect(r._id).toBe(r.id);
  });

  it('listar filtra por sede con ObjectId y ordena por creación descendente', async () => {
    const c = consulta([]);
    const model: any = { find: vi.fn(() => c) };

    await new OrdenCompraMongoRepository(model).listar({ sedeIds: [sede.toString()], estado: 'sent' });

    const [filtro] = model.find.mock.calls[0];
    expect(esOid(filtro.sedeId.$in[0], sede)).toBe(true);
    expect(filtro.status).toBe('sent');
    expect(c.sort).toHaveBeenCalledWith({ createdAt: -1 });
  });

  it('listar sin alcance de sedes no filtra por sede', async () => {
    const model: any = { find: vi.fn(() => consulta([])) };
    await new OrdenCompraMongoRepository(model).listar({ sedeIds: null });
    expect(model.find).toHaveBeenCalledWith({});
  });

  it('buscarPorId con un id inválido es null sin tocar la base', async () => {
    const model: any = { findById: vi.fn() };
    expect(await new OrdenCompraMongoRepository(model).buscarPorId('no-es-un-id')).toBeNull();
    expect(model.findById).not.toHaveBeenCalled();
  });

  it('actualizar guarda proveedor y renglones nuevos como ObjectId', async () => {
    const existente = doc({ _id: id(), status: 'draft', lines: [] as unknown[] });
    const model: any = { findById: vi.fn(() => exec(existente)) };

    await new OrdenCompraMongoRepository(model).actualizar(String(existente._id), {
      supplierId: proveedor.toString(),
      renglones: {
        lines: [{ productId: producto.toString(), description: 'x', qty: 1, qtyReceived: 0, unitCost: 1, inPurchaseUnits: false, subtotal: 1, taxAmount: 0 }],
        subtotal: 1,
        taxAmount: 0,
        total: 1,
      },
    });

    const e = existente as any;
    expect(esOid(e.supplierId, proveedor)).toBe(true);
    expect(esOid(e.lines[0].productId, producto)).toBe(true);
    expect(e.total).toBe(1);
    expect(existente.save).toHaveBeenCalled();
  });

  it('reservarAvance es un findOneAndUpdate condicionado al avance con _id como ObjectId', async () => {
    const oc = id();
    const model: any = { findOneAndUpdate: vi.fn(() => exec(doc({ _id: oc, lines: [] }))) };

    await new OrdenCompraMongoRepository(model).reservarAvance(oc.toString(), 1, 4, 6);

    const [filtro, cambio, opciones] = model.findOneAndUpdate.mock.calls[0];
    expect(esOid(filtro._id, oc)).toBe(true);
    expect(filtro['lines.1.qtyReceived']).toEqual({ $lte: 6 });
    expect(cambio).toEqual({ $inc: { 'lines.1.qtyReceived': 4 } });
    expect(opciones).toEqual({ new: true });
  });

  it('reservarAvance devuelve null si la condición no casó', async () => {
    const model: any = { findOneAndUpdate: vi.fn(() => exec(null)) };
    expect(await new OrdenCompraMongoRepository(model).reservarAvance(String(id()), 0, 1, 0)).toBeNull();
  });

  it('devolverAvance resta lo reservado', async () => {
    const oc = id();
    const model: any = { updateOne: vi.fn(() => exec({})) };
    await new OrdenCompraMongoRepository(model).devolverAvance(oc.toString(), 0, 3);
    const [filtro, cambio] = model.updateOne.mock.calls[0];
    expect(esOid(filtro._id, oc)).toBe(true);
    expect(cambio).toEqual({ $inc: { 'lines.0.qtyReceived': -3 } });
  });

  it('registrarRecepcion AGREGA con $push y guarda _id y payableId como ObjectId', async () => {
    const oc = id();
    const rec = id();
    const cxp = id();
    const model: any = { updateOne: vi.fn(() => exec({})) };

    await new OrdenCompraMongoRepository(model).registrarRecepcion(
      oc.toString(),
      { _id: rec.toString(), date: '2026-10-13', lines: [{ lineIndex: 0, qty: 1 }], userEmail: 'a@b.c', payableId: cxp.toString() },
      'partial',
    );

    const [filtro, cambio] = model.updateOne.mock.calls[0];
    expect(esOid(filtro._id, oc)).toBe(true);
    expect(esOid(cambio.$push.receipts._id, rec)).toBe(true);
    expect(esOid(cambio.$push.receipts.payableId, cxp)).toBe(true);
    expect(cambio.$set).toEqual({ status: 'partial' });
    // Nunca se reescribe la lista.
    expect(cambio.$set.receipts).toBeUndefined();
  });

  it('nuevoIdRecepcion entrega ids de Mongo distintos', () => {
    const repo = new OrdenCompraMongoRepository({} as never);
    const a = repo.nuevoIdRecepcion();
    expect(Types.ObjectId.isValid(a)).toBe(true);
    expect(repo.nuevoIdRecepcion()).not.toBe(a);
  });
});
