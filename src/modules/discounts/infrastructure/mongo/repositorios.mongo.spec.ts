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

import { DescuentoMongoRepository } from './descuento.mongo-repository';

const id = () => new Types.ObjectId();
const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const doc = <T extends object>(campos: T) => ({
  ...campos,
  toObject: () => ({ ...campos }),
  save: vi.fn(async () => undefined),
});

describe('DescuentoMongoRepository', () => {
  it('crear guarda sedeId como ObjectId y devuelve ids como cadena', async () => {
    const sedeId = id();
    const model: any = {
      create: vi.fn(async (d: any) => doc({ _id: id(), ...d })),
    };
    const repo = new DescuentoMongoRepository(model);

    const r = await repo.crear({ sedeId: sedeId.toString(), name: 'X', type: 'percent', value: 5, active: true });

    const guardado = model.create.mock.calls[0][0];
    expect(guardado.sedeId).toBeInstanceOf(Types.ObjectId);
    expect(guardado.sedeId.equals(sedeId)).toBe(true);
    expect(typeof r.sedeId).toBe('string');
    expect(r._id).toBe(r.id);
  });

  it('listarDeSede filtra por ObjectId y ordena activos primero, luego nombre', async () => {
    const sedeId = id();
    const sort = vi.fn(() => exec([doc({ _id: id(), sedeId })]));
    const model: any = { find: vi.fn(() => ({ sort })) };
    const repo = new DescuentoMongoRepository(model);

    const r = await repo.listarDeSede(sedeId.toString());

    expect(model.find.mock.calls[0][0].sedeId.equals(sedeId)).toBe(true);
    expect(sort).toHaveBeenCalledWith({ active: -1, name: 1 });
    expect(r[0]!.sedeId).toBe(sedeId.toString());
  });

  it('activosDeSede filtra por ids, sede (ObjectId) y active', async () => {
    const sedeId = id();
    const d = id();
    const model: any = { find: vi.fn(() => exec([])) };
    const repo = new DescuentoMongoRepository(model);

    await repo.activosDeSede(sedeId.toString(), [d.toString()]);

    const filtro = model.find.mock.calls[0][0];
    expect(filtro._id.$in[0].equals(d)).toBe(true);
    expect(filtro.sedeId.equals(sedeId)).toBe(true);
    expect(filtro.active).toBe(true);
  });

  it('un id inválido no consulta', async () => {
    const model: any = { findById: vi.fn(), deleteOne: vi.fn() };
    const repo = new DescuentoMongoRepository(model);
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(await repo.actualizar('x', { value: 1 })).toBeNull();
    await repo.eliminar('x');
    expect(model.findById).not.toHaveBeenCalled();
    expect(model.deleteOne).not.toHaveBeenCalled();
  });

  it('actualizar solo toca los campos enviados y guarda', async () => {
    const d = doc({ _id: id(), sedeId: id(), name: 'A', type: 'percent', value: 10, active: true });
    const model: any = { findById: vi.fn(() => exec(d)) };
    const repo = new DescuentoMongoRepository(model);

    await repo.actualizar(String(d._id), { value: 15 });

    expect((d as any).value).toBe(15);
    expect((d as any).name).toBe('A');
    expect(d.save).toHaveBeenCalledOnce();
  });
});
