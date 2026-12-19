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

import { CargoDuplicadoError, EmpleadoDuplicadoError } from '../../domain/empleado';
import { CargoMongoRepository } from './cargo.mongo-repository';
import { EmpleadoMongoRepository } from './empleado.mongo-repository';

const id = () => new Types.ObjectId();
const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const consulta = <T>(valor: T) => {
  const c: any = { exec: () => Promise.resolve(valor) };
  for (const m of ['select', 'sort', 'limit']) c[m] = vi.fn(() => c);
  return c;
};
/** Documento de Mongoose mínimo: `set` asigna, `toObject` lo vuelve plano. */
const doc = (campos: Record<string, unknown>, save = vi.fn(async () => undefined)) => {
  const d: any = {
    ...campos,
    set: vi.fn((k: string, v: unknown) => {
      d[k] = v;
    }),
    toObject: () => {
      const { set, toObject, save: _s, ...resto } = d;
      return resto;
    },
    save,
  };
  return d;
};
const esOid = (v: unknown, esperado: Types.ObjectId) => v instanceof Types.ObjectId && v.equals(esperado);
const duplicado = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });

/** `new model()` que devuelve el documento dado. */
const modeloCon = (nuevo: any, extra: Record<string, unknown> = {}) =>
  Object.assign(function () {
    return nuevo;
  }, extra) as any;

describe('EmpleadoMongoRepository · referencias como ObjectId', () => {
  it('crear guarda positionId y sedeId como ObjectId (el esquema las deja Mixed y no convierte)', async () => {
    const cargo = id();
    const sede = id();
    const nuevo = doc({ _id: id(), docType: 'CC', docNumber: '1' });
    const repo = new EmpleadoMongoRepository(modeloCon(nuevo));

    const r = await repo.crear({
      firstName: 'Ana',
      positionId: cargo.toString(),
      sedeId: sede.toString(),
      positionName: 'Cajero',
    });

    expect(esOid(nuevo.positionId, cargo)).toBe(true);
    expect(esOid(nuevo.sedeId, sede)).toBe(true);
    expect(nuevo.positionName).toBe('Cajero');
    // Hacia fuera, todo en cadenas.
    expect(r.positionId).toBe(cargo.toString());
    expect(r.sedeId).toBe(sede.toString());
    expect(r._id).toBe(r.id);
  });

  it('actualizar: null quita el campo, undefined no lo toca y las referencias vuelven a ObjectId', async () => {
    const sede = id();
    const existente = doc({ _id: id(), phone: '1', salary: 5, positionId: id(), positionName: 'X' });
    const model: any = { findById: vi.fn(() => exec(existente)) };
    const repo = new EmpleadoMongoRepository(model);

    await repo.actualizar(String(existente._id), {
      phone: null,
      salary: undefined,
      positionId: null,
      positionName: null,
      sedeId: sede.toString(),
    });

    expect(existente.phone).toBeUndefined();
    expect(existente.salary).toBe(5);
    expect(existente.positionId).toBeUndefined();
    expect(esOid(existente.sedeId, sede)).toBe(true);
    expect(existente.save).toHaveBeenCalledOnce();
  });

  it('un id inválido o inexistente da null sin guardar', async () => {
    const model: any = { findById: vi.fn(() => exec(null)) };
    const repo = new EmpleadoMongoRepository(model);
    expect(await repo.buscarPorId('no-es-id')).toBeNull();
    expect(await repo.actualizar('no-es-id', { phone: '1' })).toBeNull();
    expect(model.findById).not.toHaveBeenCalled();
    expect(await repo.actualizar(id().toString(), { phone: '1' })).toBeNull();
  });

  it('el documento repetido (E11000) se traduce al error de dominio con el documento', async () => {
    const nuevo = doc({ _id: id(), docType: 'CE', docNumber: '77' }, vi.fn(async () => { throw duplicado; }));
    const repo = new EmpleadoMongoRepository(modeloCon(nuevo));
    await expect(repo.crear({ docNumber: '77' })).rejects.toMatchObject({
      constructor: EmpleadoDuplicadoError,
      docType: 'CE',
      docNumber: '77',
    });
    const otro = doc({ _id: id() }, vi.fn(async () => { throw new Error('caído'); }));
    await expect(new EmpleadoMongoRepository(modeloCon(otro)).crear({})).rejects.toThrow('caído');
  });

  it('listar filtra por sedes con ObjectId (los guardados) y sin alcance trae todo', async () => {
    const sede = id();
    const model: any = { find: vi.fn(() => consulta([])) };
    const repo = new EmpleadoMongoRepository(model);
    await repo.listar([sede.toString()]);
    const filtro = model.find.mock.calls[0][0];
    expect(esOid(filtro.sedeId.$in[0], sede)).toBe(true);
    await repo.listar(null);
    expect(model.find.mock.calls[1][0]).toEqual({});
  });

  it('buscarPorIds ignora los inválidos y consulta con ObjectId', async () => {
    const a = id();
    const model: any = { find: vi.fn(() => exec([])) };
    const repo = new EmpleadoMongoRepository(model);
    await repo.buscarPorIds([a.toString(), 'basura']);
    expect(esOid(model.find.mock.calls[0][0]._id.$in[0], a)).toBe(true);
    expect(model.find.mock.calls[0][0]._id.$in).toHaveLength(1);
    expect(await repo.buscarPorIds(['basura'])).toEqual([]);
  });
});

describe('CargoMongoRepository', () => {
  it('crear traduce el duplicado y actualizar quita la descripción con null', async () => {
    const model: any = { create: vi.fn(async () => { throw duplicado; }) };
    await expect(new CargoMongoRepository(model).crear({ name: 'Cajero' })).rejects.toBeInstanceOf(CargoDuplicadoError);

    const existente = doc({ _id: id(), name: 'A', description: 'd', active: true });
    const repo = new CargoMongoRepository({ findById: vi.fn(() => exec(existente)) } as any);
    const r = await repo.actualizar(String(existente._id), { description: null, active: false });
    expect(existente.description).toBeUndefined();
    expect(existente.active).toBe(false);
    expect(r?.id).toBe(String(existente._id));
  });
});
