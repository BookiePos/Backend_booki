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

import { EmisorDuplicadoError } from '../../domain/sede';
import { EmisorDeSedeMongoRepository } from './emisor-de-sede.mongo-repository';

const ID = '68b0f3c2a1d4e5f6a7b8c9d0';
const doc = (o: Record<string, unknown>) => ({ toObject: () => ({ ...o }) });
const exec = <T>(v: T) => ({ exec: async () => v });

describe('EmisorDeSedeMongoRepository', () => {
  it('lee por id y por NIT con id string, y null si no existe', async () => {
    const model: any = {
      findById: vi.fn(() => exec(doc({ _id: new Types.ObjectId(ID), nitNorm: '900' }))),
      findOne: vi.fn(() => exec(null)),
    };
    const repo = new EmisorDeSedeMongoRepository(model);
    expect(await repo.buscarPorId(ID)).toMatchObject({ id: ID, nitNorm: '900' });
    expect(await repo.buscarPorNit('900')).toBeNull();
    expect(model.findOne).toHaveBeenCalledWith({ nitNorm: '900' });
  });

  it('crear traduce el índice único del NIT a un error de dominio', async () => {
    const model: any = { create: vi.fn().mockRejectedValue({ code: 11000 }) };
    await expect(
      new EmisorDeSedeMongoRepository(model).crear({ nit: '900', nitNorm: '900' }),
    ).rejects.toBeInstanceOf(EmisorDuplicadoError);
    model.create.mockRejectedValue(new Error('caída'));
    await expect(new EmisorDeSedeMongoRepository(model).crear({ nit: '900', nitNorm: '900' })).rejects.toThrow('caída');
  });

  it('actualizarDatos solo toca ese NIT y arma $set/$unset según haya', async () => {
    const model: any = { updateOne: vi.fn(() => exec(undefined)) };
    const repo = new EmisorDeSedeMongoRepository(model);
    await repo.actualizarDatos(ID, '900', { razonSocial: 'X' }, ['direccion']);
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: ID, nitNorm: '900' },
      { $set: { razonSocial: 'X' }, $unset: { direccion: '' } },
    );
    await repo.actualizarDatos(ID, '900', {}, ['direccion']);
    expect(model.updateOne).toHaveBeenLastCalledWith({ _id: ID, nitNorm: '900' }, { $unset: { direccion: '' } });
  });
});
