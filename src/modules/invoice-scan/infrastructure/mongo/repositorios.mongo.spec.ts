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

import { AliasProveedorMongoRepository } from './alias-proveedor.mongo-repository';
import { FacturaEscaneadaMongoRepository } from './factura-escaneada.mongo-repository';

const id = () => new Types.ObjectId();
const esOid = (v: unknown, esperado: Types.ObjectId) => v instanceof Types.ObjectId && v.equals(esperado);
const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const doc = <T extends object>(campos: T) => ({ ...campos, toObject: () => ({ ...campos }) });

describe('FacturaEscaneadaMongoRepository · tipo guardado (el esquema deja las referencias Mixed)', () => {
  it('crear guarda proveedor, sedes, decisiones y lo aplicado como ObjectId', async () => {
    const sede = id(), otra = id(), prod = id(), cat = id(), catNueva = id();
    const prov = id(), orden = id(), gasto = id(), creado = id(), cxp = id();
    const create = vi.fn(async (d: any) => doc({ _id: id(), ...d }));
    const r = await new FacturaEscaneadaMongoRepository({ create } as any).crear({
      pages: [{ imagePathname: 'p' }],
      status: 'uploaded',
      createdByEmail: 'a@b.c',
      history: [],
      sedeId: String(sede),
      uploaderSedeIds: [String(sede), String(otra)],
      supplierId: String(prov),
      lineDecisions: [
        {
          lineIndex: 0,
          target: 'inventory',
          createProduct: false,
          inPurchaseUnits: false,
          productId: String(prod),
          categoryId: String(cat),
          newProduct: { categoryId: String(catNueva), name: 'X' },
        },
      ],
      appliedTo: {
        supplierId: String(prov),
        purchaseOrderId: String(orden),
        expenseIds: [String(gasto)],
        createdProductIds: [String(creado)],
        payableId: String(cxp),
      },
    });

    const g = create.mock.calls[0]![0] as any;
    expect(esOid(g.sedeId, sede)).toBe(true);
    expect(g.uploaderSedeIds.every((v: unknown) => v instanceof Types.ObjectId)).toBe(true);
    expect(esOid(g.supplierId, prov)).toBe(true);
    expect(esOid(g.lineDecisions[0].productId, prod)).toBe(true);
    expect(esOid(g.lineDecisions[0].categoryId, cat)).toBe(true);
    expect(esOid(g.lineDecisions[0].newProduct.categoryId, catNueva)).toBe(true);
    expect(esOid(g.appliedTo.supplierId, prov)).toBe(true);
    expect(esOid(g.appliedTo.purchaseOrderId, orden)).toBe(true);
    expect(esOid(g.appliedTo.expenseIds[0], gasto)).toBe(true);
    expect(esOid(g.appliedTo.createdProductIds[0], creado)).toBe(true);
    expect(esOid(g.appliedTo.payableId, cxp)).toBe(true);
    // Hacia fuera, todo en cadenas.
    expect(r.sedeId).toBe(String(sede));
    expect(r.appliedTo.expenseIds).toEqual([String(gasto)]);
    expect(r._id).toBe(r.id);
  });

  it('crear sin referencias no inventa ObjectId', async () => {
    const create = vi.fn(async (d: any) => doc({ _id: id(), ...d }));
    await new FacturaEscaneadaMongoRepository({ create } as any).crear({
      pages: [],
      status: 'uploaded',
      createdByEmail: 'a@b.c',
      history: [],
    });
    const g = create.mock.calls[0]![0] as any;
    expect(g.sedeId).toBeUndefined();
    expect(g.supplierId).toBeUndefined();
  });

  it('actualizar escribe solo los campos pedidos, con las referencias como ObjectId, y agrega el historial', async () => {
    const prod = id();
    const sede = id();
    const dd = { set: vi.fn(), markModified: vi.fn(), save: vi.fn(), history: [] as unknown[] };
    const findById = vi.fn(() => exec(dd));
    const entrada = { at: new Date(), action: 'edited', detail: 'x' } as const;
    await new FacturaEscaneadaMongoRepository({ findById } as any).actualizar(
      String(id()),
      {
        status: 'extracted',
        sedeId: String(sede),
        supplierId: undefined,
        draft: { lines: [] },
        lineDecisions: [
          { lineIndex: 0, target: 'inventory', createProduct: false, inPurchaseUnits: false, productId: String(prod) },
        ],
      },
      [entrada],
    );
    const campos = dd.set.mock.calls.map((c) => c[0]);
    expect(campos).toEqual(['status', 'sedeId', 'supplierId', 'draft', 'lineDecisions']);
    // `extractions` nunca se pisa con un guardado.
    expect(campos).not.toContain('extractions');
    expect(esOid(dd.set.mock.calls[1]![1], sede)).toBe(true);
    expect(dd.set.mock.calls[2]![1]).toBeUndefined();
    expect(esOid((dd.set.mock.calls[4]![1] as any)[0].productId, prod)).toBe(true);
    expect(dd.markModified).toHaveBeenCalledWith('draft');
    expect(dd.history).toEqual([entrada]);
    expect(dd.save).toHaveBeenCalledOnce();
  });

  it('actualizar de un id inexistente o inválido no hace nada', async () => {
    const findById = vi.fn(() => exec(null));
    const repo = new FacturaEscaneadaMongoRepository({ findById } as any);
    await repo.actualizar(String(id()), { status: 'applied' });
    await repo.actualizar('no-es-id', { status: 'applied' });
    expect(findById).toHaveBeenCalledOnce();
  });

  it('buscarPorId con id inválido es null sin consultar', async () => {
    const findById = vi.fn();
    expect(await new FacturaEscaneadaMongoRepository({ findById } as any).buscarPorId('x')).toBeNull();
    expect(findById).not.toHaveBeenCalled();
  });

  it('sumarLecturas es un $inc atómico y devuelve el valor nuevo', async () => {
    const findOneAndUpdate = vi.fn(() => exec({ extractions: 3 }));
    const r = await new FacturaEscaneadaMongoRepository({ findOneAndUpdate } as any).sumarLecturas('s1', 1);
    expect(findOneAndUpdate).toHaveBeenCalledWith({ _id: 's1' }, { $inc: { extractions: 1 } }, { new: true });
    expect(r).toBe(3);
  });
});

describe('FacturaEscaneadaMongoRepository · alcance por sede', () => {
  const consultaLista = (docs: unknown[] = []) => {
    const limit = vi.fn(() => exec(docs));
    const sort = vi.fn(() => ({ limit }));
    return { find: vi.fn(() => ({ sort })), sort, limit };
  };

  it('listar con sedes: las de esas sedes y las sin sede que subió su gente (o viejas)', async () => {
    const sede = id();
    const m = consultaLista();
    await new FacturaEscaneadaMongoRepository(m as any).listar({ sedeIds: [String(sede)] });
    const filtro = (m.find.mock.calls[0] as any)[0];
    expect(filtro.$or).toHaveLength(2);
    expect(esOid(filtro.$or[0].sedeId.$in[0], sede)).toBe(true);
    expect(filtro.$or[1].sedeId).toBeNull();
    expect(filtro.$or[1].$or[0]).toEqual({ uploaderSedeIds: { $exists: false } });
    expect(esOid(filtro.$or[1].$or[1].uploaderSedeIds.$in[0], sede)).toBe(true);
    expect(m.sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(m.limit).toHaveBeenCalledWith(200);
  });

  it('listar sin restricción de sede solo filtra por estado', async () => {
    const m = consultaLista();
    await new FacturaEscaneadaMongoRepository(m as any).listar({ status: 'extracted', sedeIds: null });
    expect((m.find.mock.calls[0] as any)[0]).toEqual({ status: 'extracted' });
  });

  it('buscarHermana excluye la propia, mira solo no aplicadas y, con sedes, la misma sede o sin sede visible', async () => {
    const sede = id();
    const propia = id();
    const sort = vi.fn(() => exec(null));
    const findOne = vi.fn(() => ({ sort }));
    const repo = new FacturaEscaneadaMongoRepository({ findOne } as any);
    await repo.buscarHermana(
      { id: String(propia), supplierDocNumber: '900', invoiceNumber: 'F-1', sedeId: String(sede) },
      [String(sede)],
    );
    const filtro = (findOne.mock.calls[0] as any)[0];
    expect(esOid(filtro._id.$ne, propia)).toBe(true);
    expect(filtro).toMatchObject({
      supplierDocNumber: '900',
      invoiceNumber: 'F-1',
      status: { $in: ['uploaded', 'extracted', 'failed'] },
    });
    expect(esOid(filtro.$or[0].sedeId, sede)).toBe(true);
    expect(filtro.$or[1].sedeId).toBeNull();
    expect(sort).toHaveBeenCalledWith({ createdAt: 1 });

    await repo.buscarHermana({ id: String(propia), supplierDocNumber: '900', invoiceNumber: 'F-1' }, null);
    expect((findOne.mock.calls[1] as any)[0].$or).toBeUndefined();
  });
});

describe('AliasProveedorMongoRepository', () => {
  it('registrar hace upsert por (proveedor, texto) con ObjectId, suma un uso y no borra el contenido ya aprendido', async () => {
    const prov = id();
    const prod = id();
    const updateOne = vi.fn(() => exec({}));
    const repo = new AliasProveedorMongoRepository({ updateOne } as any);
    await repo.registrar({ supplierId: String(prov), rawText: 'harina', textoOriginal: 'HARINA', productId: String(prod) });
    const [filtro, update, opciones] = updateOne.mock.calls[0] as any[];
    expect(esOid(filtro.supplierId, prov)).toBe(true);
    expect(filtro.rawText).toBe('harina');
    expect(esOid(update.$set.productId, prod)).toBe(true);
    expect(update.$set.contenido).toBeUndefined();
    expect(update.$setOnInsert).toEqual({ textoOriginal: 'HARINA' });
    expect(update.$inc).toEqual({ hits: 1 });
    expect(opciones).toEqual({ upsert: true });

    await repo.registrar({ supplierId: String(prov), rawText: 'harina', textoOriginal: 'HARINA', productId: String(prod), contenido: 25000 });
    expect((updateOne.mock.calls[1] as any)[1].$set.contenido).toBe(25000);
  });

  it('crear guarda proveedor y producto como ObjectId y entrega cadenas', async () => {
    const prov = id();
    const prod = id();
    const create = vi.fn(async (d: any) => doc({ _id: id(), hits: 0, ...d }));
    const r = await new AliasProveedorMongoRepository({ create } as any).crear({
      supplierId: String(prov),
      rawText: 'harina',
      textoOriginal: 'Harina',
      productId: String(prod),
    });
    const g = create.mock.calls[0]![0] as any;
    expect(esOid(g.supplierId, prov)).toBe(true);
    expect(esOid(g.productId, prod)).toBe(true);
    expect(g.hits).toBe(0);
    expect(r.supplierId).toBe(String(prov));
    expect(r.productId).toBe(String(prod));
  });

  it('listar filtra con ObjectId y ordena por uso reciente, hasta 500', async () => {
    const prov = id();
    const limit = vi.fn(() => exec([]));
    const sort = vi.fn(() => ({ limit }));
    const find = vi.fn(() => ({ sort }));
    await new AliasProveedorMongoRepository({ find } as any).listar({ supplierId: String(prov) });
    expect(esOid((find.mock.calls[0] as any)[0].supplierId, prov)).toBe(true);
    expect(sort).toHaveBeenCalledWith({ lastUsedAt: -1, updatedAt: -1 });
    expect(limit).toHaveBeenCalledWith(500);
  });

  it('actualizar apunta al producto como ObjectId; contenido null lo quita; false si no existe', async () => {
    const prod = id();
    const fila: any = { productId: undefined, contenido: 10, save: vi.fn() };
    const findById = vi.fn().mockReturnValueOnce(exec(fila)).mockReturnValueOnce(exec(null));
    const repo = new AliasProveedorMongoRepository({ findById } as any);
    expect(await repo.actualizar(String(id()), { productId: String(prod), contenido: null })).toBe(true);
    expect(esOid(fila.productId, prod)).toBe(true);
    expect(fila.contenido).toBeUndefined();
    expect(fila.save).toHaveBeenCalled();
    expect(await repo.actualizar(String(id()), { contenido: 5 })).toBe(false);
  });

  it('eliminar devuelve si existía', async () => {
    const deleteOne = vi.fn().mockReturnValueOnce(exec({ deletedCount: 1 })).mockReturnValueOnce(exec({ deletedCount: 0 }));
    const repo = new AliasProveedorMongoRepository({ deleteOne } as any);
    expect(await repo.eliminar(String(id()))).toBe(true);
    expect(await repo.eliminar(String(id()))).toBe(false);
    expect(await repo.eliminar('no-es-id')).toBe(false);
  });
});
