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

import { SesionCajaMongoRepository } from './sesion-caja.mongo-repository';

const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });

describe('SesionCajaMongoRepository · turno por id y constancias offline', () => {
  it('buscarPorId entrega el turno plano; con id inválido, null sin consultar', async () => {
    const id = new Types.ObjectId();
    const sede = new Types.ObjectId();
    const campos = { _id: id, sedeId: sede, status: 'closed', openedAt: new Date() };
    const findOne = vi.fn(() => exec({ toObject: () => ({ ...campos }) }));
    const repo = new SesionCajaMongoRepository({ findOne } as any);
    const r = await repo.buscarPorId(String(id));
    expect(r).toMatchObject({ id: String(id), _id: String(id), sedeId: String(sede), status: 'closed' });
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(findOne).toHaveBeenCalledOnce();
  });

  it('agregarNotaOffline hace $push de la nota al turno por su ObjectId, aunque esté cerrado', async () => {
    const id = new Types.ObjectId();
    const updateOne = vi.fn(() => exec({}));
    await new SesionCajaMongoRepository({ updateOne } as any).agregarNotaOffline(String(id), 'FVC-000003 sin conexión');
    const [filtro, cambio] = updateOne.mock.calls[0] as any[];
    expect(filtro._id).toBeInstanceOf(Types.ObjectId);
    expect(String(filtro._id)).toBe(String(id));
    expect(cambio).toEqual({ $push: { offlineNotes: 'FVC-000003 sin conexión' } });
  });
});
