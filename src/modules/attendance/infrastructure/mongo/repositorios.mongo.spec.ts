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

import { AsistenciaMongoRepository } from './asistencia.mongo-repository';
import { SolicitudEdicionMongoRepository } from './solicitud-edicion.mongo-repository';

const id = () => new Types.ObjectId();
const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const consulta = <T>(valor: T) => {
  const c: any = { exec: () => Promise.resolve(valor) };
  for (const m of ['select', 'sort', 'limit']) c[m] = vi.fn(() => c);
  return c;
};
const doc = (campos: Record<string, unknown>): any => ({
  ...campos,
  toObject: () => ({ ...campos }),
  save: vi.fn(async () => undefined),
});
const esOid = (v: unknown, esperado: Types.ObjectId) => v instanceof Types.ObjectId && v.equals(esperado);

describe('AsistenciaMongoRepository · sedeId como ObjectId', () => {
  const clave = (sede: Types.ObjectId) => ({ sedeId: sede.toString(), employeeId: 'emp1', workDate: '2026-09-10' });

  it('fijar hace upsert con el filtro por sedeId ObjectId (de ahí lo toma el documento nuevo)', async () => {
    const sede = id();
    const guardada = doc({ _id: id(), sedeId: sede, employeeId: 'emp1', hours: 8 });
    const model: any = { findOneAndUpdate: vi.fn(() => exec(guardada)) };
    const repo = new AsistenciaMongoRepository(model);

    const r = await repo.fijar(clave(sede), { checkIn: '08:00', checkOut: '16:00', hours: 8, employeeName: 'Ana' });

    const [filtro, update, opciones] = model.findOneAndUpdate.mock.calls[0];
    expect(esOid(filtro.sedeId, sede)).toBe(true);
    expect(filtro).toMatchObject({ employeeId: 'emp1', workDate: '2026-09-10' });
    expect(update).toEqual({ $set: { checkIn: '08:00', checkOut: '16:00', hours: 8, employeeName: 'Ana' } });
    expect(opciones).toEqual({ upsert: true, new: true });
    // Hacia fuera, cadenas.
    expect(r.sedeId).toBe(sede.toString());
    expect(r._id).toBe(r.id);
  });

  it('buscar y listarDelDia filtran con ObjectId', async () => {
    const sede = id();
    const model: any = { findOne: vi.fn(() => exec(null)), find: vi.fn(() => consulta([])) };
    const repo = new AsistenciaMongoRepository(model);
    expect(await repo.buscar(clave(sede))).toBeNull();
    expect(esOid(model.findOne.mock.calls[0][0].sedeId, sede)).toBe(true);
    await repo.listarDelDia(sede.toString(), '2026-09-10');
    expect(esOid(model.find.mock.calls[0][0].sedeId, sede)).toBe(true);
  });

  it('resumir filtra por una sede o por el alcance (ObjectId) y devuelve la sede como cadena', async () => {
    const a = id();
    const b = id();
    const model: any = {
      aggregate: vi.fn(async () => [
        { _id: { employeeId: 'emp1', sedeId: a }, employeeName: 'Ana', hours: 16, days: 2 },
      ]),
    };
    const repo = new AsistenciaMongoRepository(model);

    const r = await repo.resumir({ desde: '2026-09-01', hasta: '2026-09-30', sedeId: a.toString() });
    const match1 = model.aggregate.mock.calls[0][0][0].$match;
    expect(esOid(match1.sedeId, a)).toBe(true);
    expect(match1).toMatchObject({ workDate: { $gte: '2026-09-01', $lte: '2026-09-30' }, hours: { $gt: 0 } });
    expect(r).toEqual([{ employeeId: 'emp1', sedeId: a.toString(), employeeName: 'Ana', hours: 16, days: 2 }]);

    await repo.resumir({ desde: 'x', hasta: 'y', sedeIds: [a.toString(), b.toString()] });
    const match2 = model.aggregate.mock.calls[1][0][0].$match;
    expect(match2.sedeId.$in.every((v: unknown) => v instanceof Types.ObjectId)).toBe(true);

    await repo.resumir({ desde: 'x', hasta: 'y', sedeIds: null });
    expect(model.aggregate.mock.calls[2][0][0].$match.sedeId).toBeUndefined();
  });

  it('listarTurnos pide lo mínimo para clasificar horas', async () => {
    const model: any = {
      find: vi.fn(() => consulta([doc({ _id: id(), employeeId: 'e1', workDate: '2026-09-01', checkIn: '08:00' })])),
    };
    const r = await new AsistenciaMongoRepository(model).listarTurnos(['e1'], '2026-08-31', '2026-09-30');
    expect(model.find.mock.calls[0][0]).toEqual({
      employeeId: { $in: ['e1'] },
      workDate: { $gte: '2026-08-31', $lte: '2026-09-30' },
    });
    expect(r).toEqual([{ employeeId: 'e1', workDate: '2026-09-01', checkIn: '08:00', checkOut: undefined }]);
  });
});

describe('SolicitudEdicionMongoRepository · sedeId como ObjectId', () => {
  it('crear guarda sedeId como ObjectId y lo devuelve como cadena', async () => {
    const sede = id();
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };
    const r = await new SolicitudEdicionMongoRepository(model).crear({
      sedeId: sede.toString(),
      employeeId: 'e1',
      employeeName: 'Ana',
      workDate: '2026-09-10',
      reason: 'olvidé marcar',
      status: 'pending',
    });
    expect(esOid(model.create.mock.calls[0][0].sedeId, sede)).toBe(true);
    expect(r.sedeId).toBe(sede.toString());
  });

  it('buscarPendiente y listar filtran con ObjectId', async () => {
    const sede = id();
    const model: any = { findOne: vi.fn(() => exec(null)), find: vi.fn(() => consulta([])) };
    const repo = new SolicitudEdicionMongoRepository(model);
    await repo.buscarPendiente(sede.toString(), 'e1', '2026-09-10');
    expect(esOid(model.findOne.mock.calls[0][0].sedeId, sede)).toBe(true);
    expect(model.findOne.mock.calls[0][0].status).toBe('pending');

    await repo.listar({ sedeId: sede.toString(), status: 'pending' });
    expect(esOid(model.find.mock.calls[0][0].sedeId, sede)).toBe(true);
    await repo.listar({ sedeIds: [sede.toString()] });
    expect(model.find.mock.calls[1][0].sedeId.$in[0]).toBeInstanceOf(Types.ObjectId);
    await repo.listar({ sedeIds: null });
    expect(model.find.mock.calls[2][0]).toEqual({});
  });

  it('resolver asigna el estado y guarda; un id inválido da null', async () => {
    const existente = doc({ _id: id(), sedeId: id(), status: 'pending' });
    const repo = new SolicitudEdicionMongoRepository({ findById: vi.fn(() => exec(existente)) } as any);
    const r = await repo.resolver(String(existente._id), { status: 'approved', resolvedByEmail: 'a@b.co' });
    expect((existente as any).status).toBe('approved');
    expect((existente as any).resolvedByEmail).toBe('a@b.co');
    expect(existente.save).toHaveBeenCalledOnce();
    expect(r?.id).toBe(String(existente._id));
    expect(await repo.resolver('no-es-id', { status: 'rejected' })).toBeNull();
  });
});
