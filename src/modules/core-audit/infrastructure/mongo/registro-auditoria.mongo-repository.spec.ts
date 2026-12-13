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

import { RegistroAuditoriaMongoRepository } from './registro-auditoria.mongo-repository';

const ID = '68b0f3c2a1d4e5f6a7b8c9d0';

function consulta<T>(resultado: T) {
  const q: any = { sort: vi.fn(() => q), limit: vi.fn(() => q), exec: async () => resultado };
  return q;
}

describe('RegistroAuditoriaMongoRepository', () => {
  it('es de solo agregar: no expone nada que edite o borre', () => {
    const metodos = Object.getOwnPropertyNames(RegistroAuditoriaMongoRepository.prototype);
    expect(metodos.sort()).toEqual(['constructor', 'listar', 'modulos', 'registrar']);
  });

  it('registrar agrega el registro con create', async () => {
    const model: any = { create: vi.fn().mockResolvedValue({}) };
    await new RegistroAuditoriaMongoRepository(model).registrar({ method: 'POST', path: '/x', success: true });
    expect(model.create).toHaveBeenCalledWith({ method: 'POST', path: '/x', success: true });
  });

  it('listar arma el filtro, lo más reciente primero, con tope, y devuelve ids string', async () => {
    const q = consulta([{ toObject: () => ({ _id: new Types.ObjectId(ID), method: 'POST', path: '/x', success: true }) }]);
    const model: any = { find: vi.fn(() => q) };
    const desde = new Date('2026-09-01T00:00:00');
    const hasta = new Date('2026-09-10T23:59:59.999');
    const r = await new RegistroAuditoriaMongoRepository(model).listar({
      userEmail: 'a@b.c',
      module: 'finance',
      method: 'POST',
      desde,
      hasta,
      limit: 50,
    });
    expect(model.find).toHaveBeenCalledWith({
      userEmail: 'a@b.c',
      module: 'finance',
      method: 'POST',
      at: { $gte: desde, $lte: hasta },
    });
    expect(q.sort).toHaveBeenCalledWith({ at: -1 });
    expect(q.limit).toHaveBeenCalledWith(50);
    expect(r[0]).toMatchObject({ id: ID, _id: ID, method: 'POST' });
  });

  it('listar sin filtros no manda filtro de fecha', async () => {
    const model: any = { find: vi.fn(() => consulta([])) };
    await new RegistroAuditoriaMongoRepository(model).listar({ limit: 10 });
    expect(model.find).toHaveBeenCalledWith({});
  });

  it('modulos devuelve los distintos, sin vacíos y ordenados', async () => {
    const model: any = { distinct: vi.fn(() => ({ exec: async () => ['sales', '', 'finance', null] })) };
    expect(await new RegistroAuditoriaMongoRepository(model).modulos()).toEqual(['finance', 'sales']);
  });
});
