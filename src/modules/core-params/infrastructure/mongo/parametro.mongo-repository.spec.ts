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

import { ParametroMongoRepository } from './parametro.mongo-repository';

const GLOBAL = { $or: [{ sedeId: null }, { sedeId: { $exists: false } }] };
const doc = (o: Record<string, unknown>) => ({
  _id: new Types.ObjectId('68b0f3c2a1d4e5f6a7b8c9d0'),
  key: 'k',
  label: 'K',
  group: 'general',
  valueType: 'number',
  value: 1,
  effectiveFrom: '2026-01-01',
  system: false,
  ...o,
});
function consulta<T>(resultado: T) {
  const q: any = { sort: vi.fn(() => q), exec: async () => resultado };
  return q;
}

describe('ParametroMongoRepository', () => {
  it('descartarIndiceLegado borra el índice viejo si existe y no falla si no hay colección', async () => {
    const collection = {
      indexes: vi.fn().mockResolvedValue([{ name: 'key_1_effectiveFrom_1' }, { name: '_id_' }]),
      dropIndex: vi.fn(),
    };
    const repo = new ParametroMongoRepository({ collection } as never);
    await repo.descartarIndiceLegado();
    expect(collection.dropIndex).toHaveBeenCalledWith('key_1_effectiveFrom_1');

    collection.indexes.mockResolvedValue([{ name: '_id_' }]);
    collection.dropIndex.mockClear();
    await repo.descartarIndiceLegado();
    expect(collection.dropIndex).not.toHaveBeenCalled();

    collection.indexes.mockRejectedValue(new Error('ns not found'));
    await expect(repo.descartarIndiceLegado()).resolves.toBeUndefined();
  });

  it('listarGlobales pide el ámbito global ordenado y entrega sedeId null para las viejas', async () => {
    const q = consulta([doc({ sedeId: undefined })]);
    const model: any = { find: vi.fn(() => q) };
    const [v] = await new ParametroMongoRepository(model).listarGlobales();
    expect(model.find).toHaveBeenCalledWith(GLOBAL);
    expect(q.sort).toHaveBeenCalledWith({ key: 1, effectiveFrom: -1 });
    expect(v).toMatchObject({ id: '68b0f3c2a1d4e5f6a7b8c9d0', key: 'k', sedeId: null });
  });

  it('buscarVigente: global usa el $or, con sede filtra por esa sede; siempre la de mayor vigencia <= fecha', async () => {
    const q = consulta(doc({ sedeId: 'S1' }));
    const model: any = { findOne: vi.fn(() => q) };
    const repo = new ParametroMongoRepository(model);
    expect((await repo.buscarVigente('k', '2026-05-01', 'S1'))!.sedeId).toBe('S1');
    expect(model.findOne).toHaveBeenLastCalledWith({ key: 'k', effectiveFrom: { $lte: '2026-05-01' }, sedeId: 'S1' });
    await repo.buscarVigente('k', '2026-05-01', null);
    expect(model.findOne).toHaveBeenLastCalledWith({ key: 'k', effectiveFrom: { $lte: '2026-05-01' }, ...GLOBAL });
    expect(q.sort).toHaveBeenLastCalledWith({ effectiveFrom: -1 });
    q.exec = async () => null;
    expect(await repo.buscarVigente('k', '2026-05-01', null)).toBeNull();
  });

  it('existeClave, existeVigencia, ultimaVersion y crear', async () => {
    const exists = vi.fn(() => ({ exec: async () => ({ _id: 1 }) }));
    const q = consulta(doc({}));
    const model: any = { exists, findOne: vi.fn(() => q), create: vi.fn(), distinct: vi.fn(async () => ['k']), insertMany: vi.fn() };
    const repo = new ParametroMongoRepository(model);
    expect(await repo.existeClave('k')).toBe(true);
    expect(exists).toHaveBeenLastCalledWith({ key: 'k' });
    expect(await repo.existeVigencia('k', '2026-01-01')).toBe(true);
    expect(exists).toHaveBeenLastCalledWith({ key: 'k', effectiveFrom: '2026-01-01' });
    exists.mockReturnValue({ exec: async () => null } as never);
    expect(await repo.existeClave('z')).toBe(false);
    expect((await repo.ultimaVersion('k'))!.key).toBe('k');
    expect(q.sort).toHaveBeenLastCalledWith({ effectiveFrom: -1 });
    await repo.crear({ key: 'k' } as never);
    expect(model.create).toHaveBeenCalledWith({ key: 'k' });
    expect(await repo.clavesDeSistema()).toEqual(['k']);
    expect(model.distinct).toHaveBeenCalledWith('key', { system: true });
    await repo.insertarSemillas([{ key: 'k' } as never]);
    expect(model.insertMany).toHaveBeenCalledWith([{ key: 'k' }]);
  });
});
