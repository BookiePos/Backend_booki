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

import { TarifaImpuestoMongoRepository } from './tarifa-impuesto.mongo-repository';

const doc = (o: Record<string, unknown> = {}) => ({
  _id: new Types.ObjectId('68b0f3c2a1d4e5f6a7b8c9d0'),
  code: 'IVA_19',
  name: 'IVA',
  kind: 'iva',
  rate: 19,
  basis: 'porcentaje',
  effectiveFrom: '2026-01-01',
  active: true,
  system: true,
  ...o,
});
function consulta<T>(resultado: T) {
  const q: any = { sort: vi.fn(() => q), exec: async () => resultado };
  return q;
}
const exec = <T>(v: T) => ({ exec: async () => v });

describe('TarifaImpuestoMongoRepository', () => {
  it('insertarSemillas: sin orden, e ignora el choque con el índice único (dos siembras a la vez)', async () => {
    const model: any = { insertMany: vi.fn().mockRejectedValueOnce({ code: 11000 }).mockRejectedValueOnce(new Error('caída')) };
    const repo = new TarifaImpuestoMongoRepository(model);
    await expect(repo.insertarSemillas([{ code: 'X' } as never])).resolves.toBeUndefined();
    expect(model.insertMany).toHaveBeenCalledWith([{ code: 'X' }], { ordered: false });
    await expect(repo.insertarSemillas([])).rejects.toThrow('caída');
  });

  it('codigosDeSistema pide los códigos distintos de las vigencias de sistema', async () => {
    const model: any = { distinct: vi.fn(() => exec(['IVA_19'])) };
    expect(await new TarifaImpuestoMongoRepository(model).codigosDeSistema()).toEqual(['IVA_19']);
    expect(model.distinct).toHaveBeenCalledWith('code', { system: true });
  });

  it('listar ordena por código y vigencia descendente, con id string', async () => {
    const q = consulta([doc()]);
    const model: any = { find: vi.fn(() => q) };
    const [t] = await new TarifaImpuestoMongoRepository(model).listar();
    expect(q.sort).toHaveBeenCalledWith({ code: 1, effectiveFrom: -1 });
    expect(t).toMatchObject({ id: '68b0f3c2a1d4e5f6a7b8c9d0', code: 'IVA_19', rate: 19, basis: 'porcentaje' });
  });

  it('buscarVigente toma la de mayor vigencia <= fecha, o null', async () => {
    const q = consulta(doc());
    const model: any = { findOne: vi.fn(() => q) };
    const repo = new TarifaImpuestoMongoRepository(model);
    expect((await repo.buscarVigente('IVA_19', '2026-06-01'))!.code).toBe('IVA_19');
    expect(model.findOne).toHaveBeenCalledWith({ code: 'IVA_19', effectiveFrom: { $lte: '2026-06-01' } });
    expect(q.sort).toHaveBeenCalledWith({ effectiveFrom: -1 });
    q.exec = async () => null;
    expect(await repo.buscarVigente('IVA_19', '2019-01-01')).toBeNull();
  });

  it('existeCodigo, existeVigencia, ultimaVersion y crear', async () => {
    const exists = vi.fn(() => exec({ _id: 1 }));
    const q = consulta(doc());
    const model: any = { exists, findOne: vi.fn(() => q), create: vi.fn() };
    const repo = new TarifaImpuestoMongoRepository(model);
    expect(await repo.existeCodigo('IVA_19')).toBe(true);
    expect(exists).toHaveBeenLastCalledWith({ code: 'IVA_19' });
    expect(await repo.existeVigencia('IVA_19', '2026-01-01')).toBe(true);
    expect(exists).toHaveBeenLastCalledWith({ code: 'IVA_19', effectiveFrom: '2026-01-01' });
    exists.mockReturnValue(exec(null) as never);
    expect(await repo.existeCodigo('NADA')).toBe(false);
    expect((await repo.ultimaVersion('IVA_19'))!.code).toBe('IVA_19');
    await repo.crear({ code: 'X' } as never);
    expect(model.create).toHaveBeenCalledWith({ code: 'X' });
  });

  it('actualizarMetadatos cambia todas las vigencias del código y devuelve cuántas halló', async () => {
    const model: any = { updateMany: vi.fn(() => exec({ matchedCount: 2 })) };
    expect(await new TarifaImpuestoMongoRepository(model).actualizarMetadatos('IVA_19', { active: false })).toBe(2);
    expect(model.updateMany).toHaveBeenCalledWith({ code: 'IVA_19' }, { $set: { active: false } });
  });
});
