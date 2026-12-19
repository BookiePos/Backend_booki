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

import { ProveedorDuplicadoError } from '../../domain/supplier';
import { ProveedorMongoRepository } from './proveedor.mongo-repository';

const id = () => new Types.ObjectId();
const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const doc = <T extends object>(campos: T) => ({
  ...campos,
  toObject: () => ({ ...campos }),
  save: vi.fn(async () => undefined),
});
const duplicado = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });

describe('ProveedorMongoRepository', () => {
  it('listar: activos o todos, por nombre', async () => {
    const sort = vi.fn(() => exec([doc({ _id: id(), name: 'A' })]));
    const model: any = { find: vi.fn(() => ({ sort })) };
    const repo = new ProveedorMongoRepository(model);

    const r = await repo.listar(true);
    await repo.listar(false);

    expect(model.find.mock.calls[0][0]).toEqual({ active: true });
    expect(model.find.mock.calls[1][0]).toEqual({});
    expect(sort).toHaveBeenCalledWith({ name: 1 });
    expect(r[0]!._id).toBe(r[0]!.id);
  });

  it('crear traduce el E11000 a ProveedorDuplicadoError', async () => {
    const model: any = { create: vi.fn(async () => { throw duplicado; }) };
    await expect(
      new ProveedorMongoRepository(model).crear({ name: 'X', docNumber: '1' }),
    ).rejects.toBeInstanceOf(ProveedorDuplicadoError);
  });

  it('actualizar: aplica lo presente, null quita el campo, y traduce el duplicado', async () => {
    const p = doc({ _id: id(), name: 'A', docNumber: '1', phone: '300' });
    const model: any = { findById: vi.fn(() => exec(p)) };
    const repo = new ProveedorMongoRepository(model);

    await repo.actualizar(String(p._id), { name: 'B', phone: null, email: undefined });
    expect((p as any).name).toBe('B');
    expect((p as any).phone).toBeUndefined();
    expect('email' in p).toBe(false);

    p.save.mockRejectedValueOnce(duplicado);
    await expect(repo.actualizar(String(p._id), { docNumber: '2' })).rejects.toBeInstanceOf(
      ProveedorDuplicadoError,
    );
  });

  it('un id inválido no consulta', async () => {
    const model: any = { findById: vi.fn() };
    const repo = new ProveedorMongoRepository(model);
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(await repo.actualizar('x', { active: false })).toBeNull();
    expect(model.findById).not.toHaveBeenCalled();
  });
});
