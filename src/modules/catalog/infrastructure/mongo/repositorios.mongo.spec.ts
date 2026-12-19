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

import { ListaPreciosMongoRepository } from './lista-precios.mongo-repository';
import { ProductoVendibleMongoRepository } from './producto-vendible.mongo-repository';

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

describe('ProductoVendibleMongoRepository · escritura con ObjectId', () => {
  const crea = (model: any) =>
    new ProductoVendibleMongoRepository(model, {} as never, {} as never);

  it('crear guarda categoría, ítem de inventario, receta y empaque como ObjectId', async () => {
    const cat = id();
    const inv = id();
    const ing = id();
    const bolsa = id();
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };

    const r = await crea(model).crear({
      sku: 'X',
      name: 'Galleta',
      categoryId: cat.toString(),
      inventoryProductId: inv.toString(),
      recipe: [{ productId: ing.toString(), qty: 2 }],
      packaging: [{ productId: bolsa.toString(), qty: 1 }],
    });

    const g = model.create.mock.calls[0][0];
    expect(esOid(g.categoryId, cat)).toBe(true);
    expect(esOid(g.inventoryProductId, inv)).toBe(true);
    expect(esOid(g.recipe[0].productId, ing)).toBe(true);
    expect(esOid(g.packaging[0].productId, bolsa)).toBe(true);
    // Hacia fuera, todo en cadenas.
    expect(r.inventoryProductId).toBe(inv.toString());
    expect((r.recipe[0]!.productId as string)).toBe(ing.toString());
    expect(r._id).toBe(r.id);
  });

  it('crear sin referencias no guarda ObjectId vacíos', async () => {
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };
    await crea(model).crear({ sku: 'X', name: 'Y' });
    const g = model.create.mock.calls[0][0];
    expect(g.categoryId).toBeUndefined();
    expect(g.inventoryProductId).toBeUndefined();
    expect(g.recipe).toEqual([]);
    expect(g.packaging).toEqual([]);
  });

  it('actualizar: aplica lo presente, null quita el campo y las referencias van como ObjectId', async () => {
    const cat = id();
    const bolsa = id();
    const p = doc({ _id: id(), name: 'A', description: 'd', categoryId: id(), inventoryProductId: id(), qtyPerUnit: 1 });
    const model: any = { findById: vi.fn(() => exec(p)) };
    const repo = crea(model);

    await repo.actualizar(String(p._id), {
      name: 'B',
      description: null,
      categoryId: cat.toString(),
      inventoryProductId: null,
      qtyPerUnit: null,
      packaging: [{ productId: bolsa.toString(), qty: 3 }],
      salePrice: undefined,
    });

    const c = p as any;
    expect(c.name).toBe('B');
    expect(c.description).toBeUndefined();
    expect(c.inventoryProductId).toBeUndefined();
    expect(c.qtyPerUnit).toBeUndefined();
    expect(esOid(c.categoryId, cat)).toBe(true);
    expect(esOid(c.packaging[0].productId, bolsa)).toBe(true);
    expect('salePrice' in c).toBe(false);
    expect(p.save).toHaveBeenCalledOnce();
  });

  it('los filtros por referencia usan ObjectId', async () => {
    const inv = id();
    const find = vi.fn(() => consulta([]));
    const findOne = vi.fn(() => exec(null));
    const deleteMany = vi.fn(() => exec(undefined));
    const model: any = { find, findOne, deleteMany };
    const repo = crea(model);

    await repo.listarPorInventario([inv.toString()]);
    expect((find.mock.calls[0] as any)[0].inventoryProductId.$in[0].equals(inv)).toBe(true);

    await repo.buscarAutomaticoDeInventario(inv.toString());
    expect(esOid((findOne.mock.calls[0] as any)[0].inventoryProductId, inv)).toBe(true);
    expect((findOne.mock.calls[0] as any)[0].autoFromInventory).toBe(true);

    await repo.buscarManualDeInventarioOSku(inv.toString(), 'S');
    const f = (findOne.mock.calls[1] as any)[0];
    expect(f.autoFromInventory).toEqual({ $ne: true });
    expect(esOid(f.$or[0].inventoryProductId, inv)).toBe(true);
    expect(f.$or[1]).toEqual({ sku: 'S' });

    await repo.eliminarAutomaticosDeInventario(inv.toString());
    expect(esOid((deleteMany.mock.calls[0] as any)[0].inventoryProductId, inv)).toBe(true);
  });

  it('buscarPorSku excluye el propio id con ObjectId', async () => {
    const propio = id();
    const findOne = vi.fn(() => exec(null));
    await crea({ findOne }).buscarPorSku('X', propio.toString());
    expect((findOne.mock.calls[0] as any)[0]._id.$ne.equals(propio)).toBe(true);
  });

  it('la lista con referencias resuelve categoría, ítem, receta y empaque con los modelos explícitos', async () => {
    const q = consulta([doc({ _id: id() })]);
    const model: any = { find: vi.fn(() => q) };
    const productModel = {};
    const categoryModel = {};
    const repo = new ProductoVendibleMongoRepository(model, productModel as never, categoryModel as never);

    await repo.listarConRefs(false);

    expect(model.find.mock.calls[0][0]).toEqual({ active: true });
    const rutas = q.populate.mock.calls.map((c: any) => c[0].path);
    expect(rutas).toEqual(['categoryId', 'inventoryProductId', 'recipe.productId', 'packaging.productId']);
    expect(q.populate.mock.calls[0][0].model).toBe(categoryModel);
    expect(q.populate.mock.calls[1][0].model).toBe(productModel);
  });

  it('un id inválido no consulta', async () => {
    const model: any = { findById: vi.fn(), deleteOne: vi.fn(), find: vi.fn() };
    const repo = crea(model);
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(await repo.buscarConRefs('x')).toBeNull();
    expect(await repo.actualizar('x', { active: false })).toBeNull();
    await repo.eliminar('x');
    expect(await repo.listarEmpaques(['x'])).toEqual([]);
    expect(await repo.contarPorIds(['x'])).toBe(0);
    expect(model.findById).not.toHaveBeenCalled();
    expect(model.deleteOne).not.toHaveBeenCalled();
    expect(model.find).not.toHaveBeenCalled();
  });
});

describe('ListaPreciosMongoRepository · renglones con ObjectId', () => {
  it('crear guarda catalogProductId como ObjectId y devuelve cadenas', async () => {
    const prod = id();
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };

    const r = await new ListaPreciosMongoRepository(model).crear({
      name: 'Mayorista',
      discountPercent: 10,
      items: [{ catalogProductId: prod.toString(), price: 2500, minQty: 12 }],
      active: true,
    });

    expect(esOid(model.create.mock.calls[0][0].items[0].catalogProductId, prod)).toBe(true);
    expect(r.items[0]!.catalogProductId).toBe(prod.toString());
  });

  it('actualizar reemplaza los renglones (ObjectId), limpia la descripción con null y no toca lo ausente', async () => {
    const prod = id();
    const l = doc({ _id: id(), name: 'A', description: 'x', discountPercent: 5, items: [] });
    const model: any = { findById: vi.fn(() => exec(l)) };

    await new ListaPreciosMongoRepository(model).actualizar(String(l._id), {
      description: null,
      items: [{ catalogProductId: prod.toString(), price: 1 }],
    });

    const c = l as any;
    expect(c.description).toBeUndefined();
    expect(c.name).toBe('A');
    expect(esOid(c.items[0].catalogProductId, prod)).toBe(true);
    expect(l.save).toHaveBeenCalledOnce();
  });

  it('listar: activas o todas, por nombre', async () => {
    const sort = vi.fn(() => exec([]));
    const model: any = { find: vi.fn(() => ({ sort })) };
    const repo = new ListaPreciosMongoRepository(model);
    await repo.listar(true);
    await repo.listar(false);
    expect(model.find.mock.calls[0][0]).toEqual({ active: true });
    expect(model.find.mock.calls[1][0]).toEqual({});
    expect(sort).toHaveBeenCalledWith({ name: 1 });
  });

  it('un id inválido no consulta', async () => {
    const model: any = { findById: vi.fn() };
    const repo = new ListaPreciosMongoRepository(model);
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(await repo.actualizar('x', { active: false })).toBeNull();
    expect(model.findById).not.toHaveBeenCalled();
  });
});

describe('ProductoVendibleMongoRepository · conteo por SKU', () => {
  it('contarPorSku filtra por el patrón y contarSkuAjenos con $not', async () => {
    const countDocuments = vi.fn(() => exec(3));
    const repo = new ProductoVendibleMongoRepository({ countDocuments } as any, {} as never, {} as never);
    const patron = /^PL-REST-\d{2}$/;
    expect(await repo.contarPorSku(patron)).toBe(3);
    expect(await repo.contarSkuAjenos(patron)).toBe(3);
    expect(countDocuments).toHaveBeenNthCalledWith(1, { sku: patron });
    expect(countDocuments).toHaveBeenNthCalledWith(2, { sku: { $not: patron } });
  });
});
