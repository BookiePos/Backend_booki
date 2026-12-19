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
import { EmpleadoMongoRepository, filtroNominables } from './empleado.mongo-repository';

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
      const { set: _a, toObject: _b, save: _c, ...resto } = d;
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

describe('EmpleadoMongoRepository · nómina', () => {
  it('listarNominables limita a una sede con ObjectId y ordena por apellido y nombre', async () => {
    const sede = id();
    const c = consulta([]);
    const model: any = { find: vi.fn(() => c) };
    const repo = new EmpleadoMongoRepository(model);
    await repo.listarNominables({ desde: '2026-10-01', hasta: '2026-10-31' }, sede.toString());
    expect(esOid(model.find.mock.calls[0][0].sedeId, sede)).toBe(true);
    expect(c.sort).toHaveBeenCalledWith({ lastName: 1, firstName: 1 });
    await repo.listarNominables({ desde: '2026-10-01', hasta: '2026-10-31' });
    expect(model.find.mock.calls[1][0].sedeId).toBeUndefined();
  });

  it('listarIdsDeSedes filtra por ObjectId y devuelve cadenas; marcarRetiro actualiza por _id ObjectId', async () => {
    const sede = id();
    const e1 = id();
    const model: any = {
      find: vi.fn(() => consulta([{ _id: e1 }])),
      updateOne: vi.fn(() => exec({})),
    };
    const repo = new EmpleadoMongoRepository(model);
    expect(await repo.listarIdsDeSedes([sede.toString()])).toEqual([e1.toString()]);
    expect(esOid(model.find.mock.calls[0][0].sedeId.$in[0], sede)).toBe(true);
    await repo.marcarRetiro(e1.toString(), '2026-10-20');
    const [filtro, update] = model.updateOne.mock.calls[0];
    expect(esOid(filtro._id, e1)).toBe(true);
    expect(update).toEqual({ $set: { terminationDate: '2026-10-20', status: 'retirado' } });
  });
});

/** Evalúa el filtro como lo haría Mongo, solo con los operadores que usa `filtroNominables`. */
function cumpleFiltro(f: any, e: { status: string; terminationDate?: string; salary: number }): boolean {
  const campo = (cond: any, v: any): boolean => {
    if (cond === null || typeof cond !== 'object') return v === cond;
    if ('$not' in cond) return !campo(cond.$not, v);
    if ('$gt' in cond && !(v !== undefined && v > cond.$gt)) return false;
    if ('$gte' in cond && !(v !== undefined && v >= cond.$gte)) return false;
    if ('$lte' in cond && !(v !== undefined && v <= cond.$lte)) return false;
    if ('$lt' in cond && !(v !== undefined && v < cond.$lt)) return false;
    return true;
  };
  return Object.entries(f).every(([k, cond]) =>
    k === '$or' ? (cond as any[]).some((sub) => cumpleFiltro(sub, e)) : campo(cond, (e as any)[k]),
  );
}

describe('filtroNominables: el retirado del mes entra en la corrida', () => {
  const mes = (p: string, fin: string) => filtroNominables({ desde: `${p}-01`, hasta: fin });

  it('el retirado de octubre (aunque siga «activo» por error) no entra en la corrida de noviembre', () => {
    const nov = mes('2026-11', '2026-11-30');
    const oct = mes('2026-10', '2026-10-31');
    const retiradoOct = { status: 'retirado', terminationDate: '2026-10-20', salary: 1 };
    const activoConRetiro = { status: 'activo', terminationDate: '2026-10-20', salary: 1 };
    expect(cumpleFiltro(oct, retiradoOct)).toBe(true);
    expect(cumpleFiltro(oct, activoConRetiro)).toBe(true);
    expect(cumpleFiltro(nov, retiradoOct)).toBe(false);
    expect(cumpleFiltro(nov, activoConRetiro)).toBe(false);
    expect(cumpleFiltro(nov, { status: 'activo', salary: 1 })).toBe(true);
    expect(cumpleFiltro(nov, { status: 'activo', terminationDate: '2026-12-15', salary: 1 })).toBe(true);
  });

  it('activos con salario y retirados cuyo retiro cae en el mes', () => {
    expect(mes('2026-02', '2026-02-28')).toEqual({
      salary: { $gt: 0 },
      $or: [
        { status: 'activo', terminationDate: { $not: { $lt: '2026-02-01' } } },
        { status: 'retirado', terminationDate: { $gte: '2026-02-01', $lte: '2026-02-28' } },
      ],
    });
  });
});
