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

import { OrdenProduccionMongoRepository } from './orden-produccion.mongo-repository';
import { RecetaLoteMongoRepository } from './receta-lote.mongo-repository';

const id = () => new Types.ObjectId();
const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
/** Cadena de consulta de Mongoose que termina en `valor`, sea cual sea el orden de los métodos. */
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

describe('RecetaLoteMongoRepository · tipos guardados', () => {
  const pan = id();
  const harina = id();
  const crea = (model: any, productModel: any = {}) => new RecetaLoteMongoRepository(model, productModel);

  it('crear guarda el terminado y cada insumo como ObjectId y devuelve cadenas', async () => {
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };

    const r = await crea(model).crear({
      productId: pan.toString(),
      name: 'Pan',
      outputQty: 120,
      lines: [{ productId: harina.toString(), qty: 25, note: 'tamizada' }],
      extraCost: 30_000,
      packagingCost: 0,
      active: true,
    });

    const g = model.create.mock.calls[0][0];
    expect(esOid(g.productId, pan)).toBe(true);
    expect(esOid(g.lines[0].productId, harina)).toBe(true);
    expect(g.lines[0]).toMatchObject({ qty: 25, note: 'tamizada' });
    expect(r.productId).toBe(pan.toString());
    expect((r.lines[0]!.productId as string)).toBe(harina.toString());
    expect(r._id).toBe(r.id);
  });

  it('buscarVigentePorProducto filtra con ObjectId y solo las activas', async () => {
    const model: any = { findOne: vi.fn(() => exec(null)) };
    expect(await crea(model).buscarVigentePorProducto(pan.toString())).toBeNull();
    const [filtro] = model.findOne.mock.calls[0];
    expect(esOid(filtro.productId, pan)).toBe(true);
    expect(filtro.active).toBe(true);
  });

  it('existeParaProducto consulta con ObjectId y entrega un booleano', async () => {
    const model: any = { exists: vi.fn(() => exec({ _id: id() })) };
    expect(await crea(model).existeParaProducto(pan.toString())).toBe(true);
    expect(esOid(model.exists.mock.calls[0][0].productId, pan)).toBe(true);
    const vacio: any = { exists: vi.fn(() => exec(null)) };
    expect(await crea(vacio).existeParaProducto(pan.toString())).toBe(false);
  });

  it('los listados resuelven terminado e insumos pasando el modelo explícito a populate', async () => {
    const c = consulta([]);
    const model: any = { find: vi.fn(() => c) };
    const productModel = { marca: 'product' };

    await crea(model, productModel).listarConRefs(false);

    expect(model.find).toHaveBeenCalledWith({ active: true });
    const rutas = c.populate.mock.calls.map(([p]: any[]) => [p.path, p.model]);
    expect(rutas).toEqual([
      ['productId', productModel],
      ['lines.productId', productModel],
    ]);
    expect(c.sort).toHaveBeenCalledWith({ name: 1 });
  });

  it('buscarPorId con un id inválido es null sin tocar la base', async () => {
    const model: any = { findById: vi.fn() };
    expect(await crea(model).buscarPorId('no-es-un-id')).toBeNull();
    expect(model.findById).not.toHaveBeenCalled();
  });

  it('actualizar reescribe los insumos como ObjectId y deja intacto lo que no viene', async () => {
    const existente = doc({ _id: id(), name: 'Pan', active: true, lines: [] as unknown[] });
    const model: any = { findById: vi.fn(() => exec(existente)) };

    await crea(model).actualizar(String(existente._id), {
      lines: [{ productId: harina.toString(), qty: 2 }],
      extraCost: 5,
    });

    const e = existente as any;
    expect(esOid(e.lines[0].productId, harina)).toBe(true);
    expect(e.extraCost).toBe(5);
    expect(e.name).toBe('Pan');
    expect(existente.save).toHaveBeenCalled();
  });

  it('eliminar borra por _id como ObjectId', async () => {
    const model: any = { deleteOne: vi.fn(() => exec({})) };
    await crea(model).eliminar(pan.toString());
    expect(esOid(model.deleteOne.mock.calls[0][0]._id, pan)).toBe(true);
  });
});

describe('OrdenProduccionMongoRepository · tipos guardados y cierre idempotente', () => {
  const sede = id();
  const pan = id();
  const harina = id();
  const bom = id();
  const crea = (model: any) => new OrdenProduccionMongoRepository(model);

  const base = {
    number: 'OP-000001',
    sedeId: sede.toString(),
    status: 'draft' as const,
    date: '2026-10-13',
    productId: pan.toString(),
    productName: 'Pan',
    unit: 'und',
    plannedQty: 120,
    producedQty: 0,
    extraCost: 0,
    packagingCost: 0,
    materialsCost: 0,
    totalCost: 0,
    unitCost: 0,
    createdByEmail: 'a@b.c',
  };
  const renglon = {
    productId: harina.toString(),
    description: 'Harina',
    unit: 'kg',
    qty: 25,
    qtyConsumed: 0,
    unitCost: 0,
    subtotal: 0,
  };

  it('crear guarda sede, receta, terminado e insumos como ObjectId', async () => {
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };

    const r = await crea(model).crear({ ...base, bomId: bom.toString(), lines: [renglon] });

    const g = model.create.mock.calls[0][0];
    expect(esOid(g.sedeId, sede)).toBe(true);
    expect(esOid(g.productId, pan)).toBe(true);
    expect(esOid(g.bomId, bom)).toBe(true);
    expect(esOid(g.lines[0].productId, harina)).toBe(true);
    expect(r.sedeId).toBe(sede.toString());
    expect(r.lines[0]!.productId).toBe(harina.toString());
  });

  it('crear sin receta no inventa bomId', async () => {
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };
    await crea(model).crear({ ...base, lines: [renglon] });
    expect(model.create.mock.calls[0][0].bomId).toBeUndefined();
  });

  it('listar filtra por sedes con ObjectId y ordena por creación descendente', async () => {
    const c = consulta([]);
    const model: any = { find: vi.fn(() => c) };

    await crea(model).listar({ sedeIds: [sede.toString()], estado: 'done' });

    const [filtro] = model.find.mock.calls[0];
    expect(esOid(filtro.sedeId.$in[0], sede)).toBe(true);
    expect(filtro.status).toBe('done');
    expect(c.sort).toHaveBeenCalledWith({ createdAt: -1 });
  });

  it('actualizar con insumos nuevos los guarda como ObjectId y reemplaza la receta de origen', async () => {
    const existente = doc({ _id: id(), status: 'draft', lines: [] as unknown[], bomId: bom });
    const model: any = { findById: vi.fn(() => exec(existente)) };

    await crea(model).actualizar(String(existente._id), {
      plannedQty: 60,
      insumos: { lines: [renglon], extraCost: 1, packagingCost: 2, bomId: undefined },
    });

    const e = existente as any;
    expect(esOid(e.lines[0].productId, harina)).toBe(true);
    expect(e.bomId).toBeUndefined();
    expect(e.plannedQty).toBe(60);
    expect(e.extraCost).toBe(1);
    expect(e.packagingCost).toBe(2);
  });

  it('reservarCierre es un findOneAndUpdate condicionado al estado abierto, con _id como ObjectId', async () => {
    const oc = id();
    const model: any = { findOneAndUpdate: vi.fn(() => exec(doc({ _id: oc, status: 'done', lines: [] }))) };
    const hora = new Date('2026-10-13T10:00:00Z');

    const r = await crea(model).reservarCierre(oc.toString(), {
      producedQty: 114,
      extraCost: 30_000,
      packagingCost: 0,
      lotCode: 'OP-OP-000001',
      expiresAt: '2026-10-20',
      note: 'n',
      completedAt: hora,
      completedByEmail: 'a@b.c',
      consumidos: [25, 0.5],
    });

    const [filtro, cambio, opciones] = model.findOneAndUpdate.mock.calls[0];
    expect(esOid(filtro._id, oc)).toBe(true);
    expect(filtro.status).toEqual({ $in: ['draft', 'in_progress'] });
    expect(cambio.$set).toMatchObject({
      status: 'done',
      producedQty: 114,
      lotCode: 'OP-OP-000001',
      completedAt: hora,
      'lines.0.qtyConsumed': 25,
      'lines.1.qtyConsumed': 0.5,
    });
    expect(opciones).toEqual({ new: true });
    expect(r?.id).toBe(oc.toString());
  });

  it('reservarCierre devuelve null si otra llamada ya cerró la orden', async () => {
    const model: any = { findOneAndUpdate: vi.fn(() => exec(null)) };
    const r = await crea(model).reservarCierre(String(id()), {
      producedQty: 1,
      extraCost: 0,
      packagingCost: 0,
      lotCode: 'x',
      completedAt: new Date(),
      completedByEmail: 'a@b.c',
      consumidos: [],
    });
    expect(r).toBeNull();
  });

  it('registrarCosteo fija el costeo y el de cada renglón, y guarda', async () => {
    const existente = doc({ _id: id(), lines: [{ qty: 25, unitCost: 0, subtotal: 0 }] });
    const model: any = { findById: vi.fn(() => exec(existente)) };

    await crea(model).registrarCosteo(String(existente._id), {
      materialsCost: 78_000,
      totalCost: 117_960,
      unitCost: 983,
      renglones: [{ subtotal: 78_000, unitCost: 3_120 }],
    });

    const e = existente as any;
    expect(e.materialsCost).toBe(78_000);
    expect(e.totalCost).toBe(117_960);
    expect(e.unitCost).toBe(983);
    expect(e.lines[0]).toMatchObject({ subtotal: 78_000, unitCost: 3_120 });
    expect(existente.save).toHaveBeenCalled();
  });

  it('ultimasTerminadasPorProducto agrega con ObjectId y entrega cadenas', async () => {
    const orden = id();
    const hora = new Date('2026-10-13T10:00:00Z');
    const model: any = {
      aggregate: vi.fn(async () => [
        { _id: pan, order: { _id: orden, number: 'OP-000001', date: '2026-10-13', completedAt: hora, producedQty: 120, unitCost: 983, totalCost: 117_960 } },
      ]),
    };

    const r = await crea(model).ultimasTerminadasPorProducto([pan.toString()]);

    const [etapas] = model.aggregate.mock.calls[0];
    expect(esOid(etapas[0].$match.productId.$in[0], pan)).toBe(true);
    expect(etapas[0].$match.status).toBe('done');
    expect(r).toEqual([
      { productId: pan.toString(), id: orden.toString(), number: 'OP-000001', date: '2026-10-13', completedAt: hora, producedQty: 120, unitCost: 983, totalCost: 117_960 },
    ]);
  });
});

describe('OrdenProduccionMongoRepository · por números', () => {
  it('busca con $in sobre los números', async () => {
    const find = vi.fn(() => ({ exec: () => Promise.resolve([]) }));
    expect(await new OrdenProduccionMongoRepository({ find } as any).buscarPorNumeros(['OP-1'])).toEqual([]);
    expect(find).toHaveBeenCalledWith({ number: { $in: ['OP-1'] } });
  });
});
