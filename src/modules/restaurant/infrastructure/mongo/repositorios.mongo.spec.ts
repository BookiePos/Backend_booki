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

import { ComandaMongoRepository } from './comanda.mongo-repository';
import { MesaMongoRepository } from './mesa.mongo-repository';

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
  set: vi.fn(function (this: any, k: string, v: unknown) {
    this[k] = v;
  }),
});
const esOid = (v: unknown, esperado: Types.ObjectId) => v instanceof Types.ObjectId && v.equals(esperado);

const TOTALES = { subtotal: 100, incAmount: 7, tipAmount: 10, total: 110 };

describe('MesaMongoRepository · tipos guardados', () => {
  const sede = id();
  const mesa = id();
  const crea = (model: any) => new MesaMongoRepository(model);

  it('crear guarda la sede como ObjectId y devuelve cadenas', async () => {
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };

    const r = await crea(model).crear({ sedeId: sede.toString(), name: 'Mesa 1', zone: 'Principal', seats: 4, status: 'free' });

    expect(esOid(model.create.mock.calls[0][0].sedeId, sede)).toBe(true);
    expect(r.sedeId).toBe(sede.toString());
    expect(r._id).toBe(r.id);
  });

  it('listar filtra por sedes con ObjectId y ordena por zona y nombre', async () => {
    const c = consulta([]);
    const model: any = { find: vi.fn(() => c) };

    await crea(model).listar([sede.toString()]);

    expect(esOid(model.find.mock.calls[0][0].sedeId.$in[0], sede)).toBe(true);
    expect(c.sort).toHaveBeenCalledWith({ zone: 1, name: 1 });
    await crea(model).listar(null);
    expect(model.find).toHaveBeenLastCalledWith({});
  });

  it('ocupar fija el estado y la comanda como ObjectId', async () => {
    const comanda = id();
    const model: any = { updateOne: vi.fn(() => exec({})) };

    await crea(model).ocupar(mesa.toString(), comanda.toString());

    const [filtro, cambio] = model.updateOne.mock.calls[0];
    expect(esOid(filtro._id, mesa)).toBe(true);
    expect(cambio.status).toBe('occupied');
    expect(esOid(cambio.currentOrderId, comanda)).toBe(true);
  });

  it('liberar deja la mesa libre y sin comanda (null), y cambiarEstado solo toca el estado', async () => {
    const model: any = { updateOne: vi.fn(() => exec({})) };

    await crea(model).liberar(mesa.toString());
    expect(model.updateOne.mock.calls[0][1]).toEqual({ status: 'free', currentOrderId: null });

    await crea(model).cambiarEstado(mesa.toString(), 'bill_requested');
    expect(model.updateOne.mock.calls[1][1]).toEqual({ status: 'bill_requested' });
    expect(esOid(model.updateOne.mock.calls[1][0]._id, mesa)).toBe(true);
  });

  it('actualizar aplica solo lo que viene y guarda', async () => {
    const existente = doc({ _id: mesa, name: 'Mesa 1', zone: 'Principal', seats: 4, active: true });
    const model: any = { findById: vi.fn(() => exec(existente)) };

    await crea(model).actualizar(mesa.toString(), { seats: 6 });

    expect((existente as any).seats).toBe(6);
    expect((existente as any).name).toBe('Mesa 1');
    expect(existente.save).toHaveBeenCalled();
  });

  it('buscarPorId con un id inválido es null sin tocar la base', async () => {
    const model: any = { findById: vi.fn() };
    expect(await crea(model).buscarPorId('no-es-un-id')).toBeNull();
    expect(model.findById).not.toHaveBeenCalled();
  });
});

describe('ComandaMongoRepository · tipos guardados', () => {
  const sede = id();
  const mesa = id();
  const producto = id();
  const comanda = id();
  const crea = (model: any) => new ComandaMongoRepository(model);

  const item = (extra: object = {}) => ({ name: 'Jugo', qty: 1, unitPrice: 10, sentToKitchen: false, ...extra });
  const nueva = {
    number: 'CMD-000001',
    sedeId: sede.toString(),
    tableId: mesa.toString(),
    tableName: 'Mesa 1',
    guests: 1,
    status: 'open' as const,
    subtotal: 0,
    incRate: 8,
    incAmount: 0,
    tipRate: 10,
    tipAccepted: true,
    tipAmount: 0,
    total: 0,
    waiterEmail: 'a@b.c',
  };

  it('crear guarda sede y mesa como ObjectId, con la lista de ítems vacía', async () => {
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };

    const r = await crea(model).crear(nueva);

    const g = model.create.mock.calls[0][0];
    expect(esOid(g.sedeId, sede)).toBe(true);
    expect(esOid(g.tableId, mesa)).toBe(true);
    expect(g.items).toEqual([]);
    expect(r.tableId).toBe(mesa.toString());
  });

  it('agregarItems guarda el producto de cada ítem como ObjectId, agrega y fija los totales', async () => {
    const existente = doc({ _id: comanda, items: [] as unknown[] });
    const model: any = { findById: vi.fn(() => exec(existente)) };

    await crea(model).agregarItems(comanda.toString(), [item({ productId: producto.toString() }), item()], TOTALES);

    const e = existente as any;
    expect(e.items).toHaveLength(2);
    expect(esOid(e.items[0].productId, producto)).toBe(true);
    // Un ítem de texto libre no inventa referencia.
    expect(e.items[1].productId).toBeUndefined();
    expect(e).toMatchObject(TOTALES);
    expect(existente.save).toHaveBeenCalled();
  });

  it('quitarItem saca solo el subdocumento con ese _id', async () => {
    const a = id();
    const b = id();
    const existente = doc({ _id: comanda, items: [{ _id: a, name: 'A' }, { _id: b, name: 'B' }] });
    const model: any = { findById: vi.fn(() => exec(existente)) };

    await crea(model).quitarItem(comanda.toString(), a.toString(), TOTALES);

    expect((existente as any).items.map((i: any) => i.name)).toEqual(['B']);
    expect((existente as any).total).toBe(110);
  });

  it('enviarACocina marca todos los ítems, el estado y la hora', async () => {
    const hora = new Date('2026-10-13T10:00:00Z');
    const existente = doc({ _id: comanda, status: 'open', items: [{ sentToKitchen: false }, { sentToKitchen: true }] });
    const model: any = { findById: vi.fn(() => exec(existente)) };

    await crea(model).enviarACocina(comanda.toString(), hora);

    const e = existente as any;
    expect(e.items.every((i: any) => i.sentToKitchen)).toBe(true);
    expect(e.status).toBe('sent');
    expect(e.sentAt).toBe(hora);
  });

  it('actualizar guarda la cuenta POS como ObjectId y con null la quita', async () => {
    const pos = id();
    const existente = doc({ _id: comanda, status: 'open' });
    const model: any = { findById: vi.fn(() => exec(existente)) };

    await crea(model).actualizar(comanda.toString(), { posOrderId: pos.toString(), status: 'billed', totales: TOTALES });
    const e = existente as any;
    expect(esOid(e.posOrderId, pos)).toBe(true);
    expect(e.status).toBe('billed');
    expect(e.total).toBe(110);

    await crea(model).actualizar(comanda.toString(), { posOrderId: null, status: 'open' });
    expect(existente.set).toHaveBeenCalledWith('posOrderId', undefined);
    expect(e.posOrderId).toBeUndefined();
  });

  it('listar filtra por sedes con ObjectId y estado, y ordena por creación descendente', async () => {
    const c = consulta([]);
    const model: any = { find: vi.fn(() => c) };

    await crea(model).listar({ sedeIds: [sede.toString()], estado: 'open' });

    const [filtro] = model.find.mock.calls[0];
    expect(esOid(filtro.sedeId.$in[0], sede)).toBe(true);
    expect(filtro.status).toBe('open');
    expect(c.sort).toHaveBeenCalledWith({ createdAt: -1 });
  });
});
