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

import { ExistenciaMongoRepository } from './existencia.mongo-repository';
import { LoteMongoRepository } from './lote.mongo-repository';
import { MovimientoMongoRepository } from './movimiento.mongo-repository';
import { ProductoMongoRepository } from './producto.mongo-repository';
import { TransaccionInventarioMongo } from './transaccion-inventario.mongo';
import { comoUnidad } from './sesion';

const P = new Types.ObjectId().toString();
const S = new Types.ObjectId().toString();
const L = new Types.ObjectId().toString();

/** Documento mínimo: solo lo que `aPlano` lee. */
const doc = (obj: Record<string, unknown>) => ({ toObject: () => ({ ...obj }) });
/** Consulta encadenable que termina en `exec`. */
function consulta<T>(resultado: T) {
  const q: any = {
    session: vi.fn(() => q),
    sort: vi.fn(() => q),
    limit: vi.fn(() => q),
    skip: vi.fn(() => q),
    exec: async () => resultado,
  };
  return q;
}
const sesion = { id: 'sesion' };
const unidad = comoUnidad(sesion as never);

describe('ExistenciaMongoRepository', () => {
  it('descontarSiHay: condición y $inc van en UNA operación, dentro de la sesión', async () => {
    const modelo: any = {
      findOneAndUpdate: vi.fn(() => consulta(doc({ _id: new Types.ObjectId(), productId: new Types.ObjectId(P), sedeId: new Types.ObjectId(S), qty: 5 }))),
    };
    const item = await new ExistenciaMongoRepository(modelo).descontarSiHay(P, S, 3, unidad);
    const [filtro, cambio, opts] = modelo.findOneAndUpdate.mock.calls[0];
    expect(filtro.qty).toEqual({ $gte: 3 });
    expect(String(filtro.productId)).toBe(P);
    expect(cambio).toEqual({ $inc: { qty: -3 } });
    expect(opts).toMatchObject({ new: true, session: sesion });
    expect(item).toMatchObject({ productId: P, sedeId: S, qty: 5 });
  });

  it('descontarSiHay: si no alcanza devuelve null (la condición no se cumplió)', async () => {
    const modelo: any = { findOneAndUpdate: vi.fn(() => consulta(null)) };
    expect(await new ExistenciaMongoRepository(modelo).descontarSiHay(P, S, 99)).toBeNull();
  });

  it('sumar: $inc con upsert y devuelve la existencia resultante', async () => {
    const modelo: any = {
      findOneAndUpdate: vi.fn(() => consulta(doc({ _id: new Types.ObjectId(), productId: new Types.ObjectId(P), sedeId: new Types.ObjectId(S), qty: 8 }))),
    };
    const item = await new ExistenciaMongoRepository(modelo).sumar(P, S, 8, unidad);
    const [, cambio, opts] = modelo.findOneAndUpdate.mock.calls[0];
    expect(cambio).toEqual({ $inc: { qty: 8 } });
    expect(opts).toMatchObject({ upsert: true, new: true, session: sesion });
    expect(item.qty).toBe(8);
  });

  it('listar: limita por las sedes permitidas con $in cuando no se pide una', async () => {
    const q = consulta([]);
    const modelo: any = { find: vi.fn(() => q) };
    await new ExistenciaMongoRepository(modelo).listar({ restringirA: [S] });
    expect(modelo.find.mock.calls[0][0].sedeId.$in.map(String)).toEqual([S]);
    await new ExistenciaMongoRepository(modelo).listar({ sedeId: S, restringirA: [L] });
    expect(String(modelo.find.mock.calls[1][0].sedeId)).toBe(S);
  });

  it('sumarPorProducto: sin productos no consulta', async () => {
    const modelo: any = { aggregate: vi.fn() };
    expect((await new ExistenciaMongoRepository(modelo).sumarPorProducto([], {})).size).toBe(0);
    expect(modelo.aggregate).not.toHaveBeenCalled();
  });
});

describe('LoteMongoRepository', () => {
  it('sumarAExistente: $inc de qty e initialQty sobre código + vencimiento', async () => {
    const modelo: any = { findOneAndUpdate: vi.fn(() => consulta(null)) };
    const r = await new LoteMongoRepository(modelo).sumarAExistente(
      { productoId: P, sedeId: S, lotCode: 'L1', expiresAt: null },
      4,
      unidad,
    );
    const [filtro, cambio, opts] = modelo.findOneAndUpdate.mock.calls[0];
    expect(filtro).toMatchObject({ lotCode: 'L1', expiresAt: null });
    expect(cambio).toEqual({ $inc: { qty: 4, initialQty: 4 } });
    expect(opts).toMatchObject({ new: true, session: sesion });
    expect(r).toBeNull();
  });

  it('devolver: $inc de la cantidad al lote, en la sesión', async () => {
    const modelo: any = { updateOne: vi.fn(() => consulta({})) };
    await new LoteMongoRepository(modelo).devolver(L, 6, unidad);
    const [filtro, cambio, opts] = modelo.updateOne.mock.calls[0];
    expect(String(filtro._id)).toBe(L);
    expect(cambio).toEqual({ $inc: { qty: 6 } });
    expect(opts).toEqual({ session: sesion });
  });

  it('fijarCantidad: $set de lo que quedó tras tomar del lote', async () => {
    const modelo: any = { updateOne: vi.fn(() => consulta({})) };
    await new LoteMongoRepository(modelo).fijarCantidad(L, 2, unidad);
    expect(modelo.updateOne.mock.calls[0][1]).toEqual({ $set: { qty: 2 } });
  });

  it('listarPorEstado: vencidos, por vencer y vigentes arman el filtro de vencimiento', async () => {
    const q = consulta([]);
    const modelo: any = { find: vi.fn(() => q) };
    const repo = new LoteMongoRepository(modelo);
    const ahora = new Date('2026-01-01');
    const limite = new Date('2026-02-01');
    await repo.listarPorEstado({ ahora, limite, tope: 500, estado: 'expired' });
    expect(modelo.find.mock.calls[0][0].expiresAt).toEqual({ $lt: ahora });
    await repo.listarPorEstado({ ahora, limite, tope: 500, estado: 'expiring' });
    expect(modelo.find.mock.calls[1][0].expiresAt).toEqual({ $gte: ahora, $lte: limite });
    await repo.listarPorEstado({ ahora, limite, tope: 500, estado: 'ok' });
    expect(modelo.find.mock.calls[2][0].$or).toEqual([{ expiresAt: { $gt: limite } }, { expiresAt: null }]);
    expect(q.limit).toHaveBeenCalledWith(500);
  });
});

describe('MovimientoMongoRepository', () => {
  it('registrar: respeta el orden pedido y la sesión, y devuelve planos con id string', async () => {
    const _id = new Types.ObjectId();
    const modelo: any = {
      create: vi.fn(async () => [doc({ _id, productId: new Types.ObjectId(P), sedeId: new Types.ObjectId(S), type: 'merge_in', delta: 1 })]),
    };
    const r = await new MovimientoMongoRepository(modelo).registrar(
      [{ type: 'merge_in', productId: P, sedeId: S, delta: 1, balanceAfter: 1, userId: 'u' }],
      { unidad, ordenado: true },
    );
    expect(modelo.create.mock.calls[0][1]).toEqual({ session: sesion, ordered: true });
    expect(String(modelo.create.mock.calls[0][0][0].productId)).toBe(P);
    expect(r[0]).toMatchObject({ id: String(_id), _id: String(_id), productId: P });
  });

  it('listarMermas: solo tipo waste, con rango de fechas y tope', async () => {
    const q = consulta([]);
    const modelo: any = { find: vi.fn(() => q) };
    const desde = new Date('2026-09-01');
    const hasta = new Date('2026-09-30');
    await new MovimientoMongoRepository(modelo).listarMermas({ desde, hasta, tope: 5000 });
    expect(modelo.find.mock.calls[0][0]).toMatchObject({ type: 'waste', createdAt: { $gte: desde, $lte: hasta } });
    expect(q.limit).toHaveBeenCalledWith(5000);
  });

  it('tieneHistoriaReal: ignora muestra y ventas', async () => {
    const modelo: any = { exists: vi.fn(() => consulta({ _id: 1 })) };
    expect(await new MovimientoMongoRepository(modelo).tieneHistoriaReal(P)).toBe(true);
    expect(modelo.exists.mock.calls[0][0].type).toEqual({ $nin: ['sample', 'sale', 'sale_void'] });
  });
});

describe('ProductoMongoRepository', () => {
  it('listar: el filtro de empaque usa $ne true para las fichas sin la marca', async () => {
    const q = consulta([]);
    const modelo: any = { find: vi.fn(() => q) };
    const repo = new ProductoMongoRepository(modelo);
    await repo.listar({ incluirInactivos: false, esEmpaque: false });
    expect(modelo.find.mock.calls[0][0]).toEqual({ active: true, isPackaging: { $ne: true } });
    await repo.listar({ incluirInactivos: true, esEmpaque: true });
    expect(modelo.find.mock.calls[1][0]).toEqual({ isPackaging: true });
  });

  it('actualizar: aplica lo dado (undefined quita el campo), guarda en la sesión y devuelve plano', async () => {
    const _id = new Types.ObjectId();
    const fila = doc({ _id, sku: 'A', name: 'Nuevo' }) as any;
    fila.set = vi.fn();
    fila.save = vi.fn(async () => undefined);
    const q = consulta(fila);
    const modelo: any = { findById: vi.fn(() => q) };
    const r = await new ProductoMongoRepository(modelo).actualizar(
      String(_id),
      { name: 'Nuevo', imageUrl: undefined, categoryId: P },
      unidad,
    );
    expect(fila.set).toHaveBeenCalledWith('name', 'Nuevo');
    expect(fila.set).toHaveBeenCalledWith('imageUrl', undefined);
    expect(String(fila.set.mock.calls.find((c: any[]) => c[0] === 'categoryId')![1])).toBe(P);
    expect(fila.save).toHaveBeenCalledWith({ session: sesion });
    expect(r).toMatchObject({ id: String(_id), name: 'Nuevo' });
  });

  it('actualizar y buscarPorId: un id inválido es null sin consultar', async () => {
    const modelo: any = { findById: vi.fn() };
    const repo = new ProductoMongoRepository(modelo);
    expect(await repo.actualizar('xx', {})).toBeNull();
    expect(await repo.buscarPorId('xx')).toBeNull();
    expect(modelo.findById).not.toHaveBeenCalled();
  });
});

describe('TransaccionInventarioMongo', () => {
  it('corre la función dentro de connection.transaction y le pasa la sesión como unidad', async () => {
    const connection = { transaction: vi.fn((cb: any) => cb(sesion)) };
    const tx = new TransaccionInventarioMongo({ connectionFor: () => connection } as never);
    const r = await tx.ejecutar(async (u) => u);
    expect(r).toBe(sesion);
  });

  it('sin replica set repite SIN sesión; otro error se propaga', async () => {
    const sinReplica = { transaction: vi.fn(async () => { throw new Error('Transaction numbers are only allowed on a replica set member'); }) };
    const fn = vi.fn(async (u?: unknown) => u ?? 'sin-sesion');
    expect(await new TransaccionInventarioMongo({ connectionFor: () => sinReplica } as never).ejecutar(fn)).toBe('sin-sesion');

    const roto = { transaction: vi.fn(async () => { throw new Error('boom'); }) };
    await expect(new TransaccionInventarioMongo({ connectionFor: () => roto } as never).ejecutar(fn)).rejects.toThrow('boom');
  });
});

describe('ProductoMongoRepository · SKU en lote', () => {
  it('buscarPorSkus usa $in y contarSkuAjenos usa $not', async () => {
    const find = vi.fn(() => ({ exec: () => Promise.resolve([]) }));
    const countDocuments = vi.fn(() => ({ exec: () => Promise.resolve(2) }));
    const repo = new ProductoMongoRepository({ find, countDocuments } as any);
    expect(await repo.buscarPorSkus(['A', 'B'])).toEqual([]);
    expect(find).toHaveBeenCalledWith({ sku: { $in: ['A', 'B'] } });
    const patron = /^PL-/;
    expect(await repo.contarSkuAjenos(patron)).toBe(2);
    expect(countDocuments).toHaveBeenCalledWith({ sku: { $not: patron } });
  });
});

describe('Lotes y kardex · lectura para trazabilidad', () => {
  it('notasDeSalidasDeProduccion filtra por lotId ObjectId y type production_out', async () => {
    const lote = new Types.ObjectId();
    const select = vi.fn(() => ({ exec: () => Promise.resolve([{ note: 'Producción OP-1' }, {}]) }));
    const find = vi.fn(() => ({ select }));
    const notas = await new MovimientoMongoRepository({ find } as any).notasDeSalidasDeProduccion(String(lote));
    const filtro = (find.mock.calls[0] as any)[0];
    expect(filtro.lotId).toBeInstanceOf(Types.ObjectId);
    expect(filtro.type).toBe('production_out');
    expect(notas).toEqual(['Producción OP-1', undefined]);
  });

  it('buscarDeProductoPorCodigo filtra por productId ObjectId y código', async () => {
    const prod = new Types.ObjectId();
    const find = vi.fn(() => ({ exec: () => Promise.resolve([]) }));
    await new LoteMongoRepository({ find } as any).buscarDeProductoPorCodigo(String(prod), 'OP-1');
    const filtro = (find.mock.calls[0] as any)[0];
    expect(filtro.productId).toBeInstanceOf(Types.ObjectId);
    expect(filtro.lotCode).toBe('OP-1');
  });
});
