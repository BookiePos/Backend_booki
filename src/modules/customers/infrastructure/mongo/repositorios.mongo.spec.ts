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

import { ClienteDuplicadoError } from '../../domain/customer';
import { ClienteMongoRepository } from './cliente.mongo-repository';

const id = () => new Types.ObjectId();
const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const doc = <T extends object>(campos: T) => ({
  ...campos,
  toObject: () => ({ ...campos }),
  save: vi.fn(async () => undefined),
});
const duplicado = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });

/** Repositorio con un modelo cuya consulta `find` devuelve `[]` y guarda el filtro. */
function conFind() {
  const query: any = { sort: vi.fn(() => query), limit: vi.fn(() => query), exec: vi.fn().mockResolvedValue([]) };
  const model: any = { find: vi.fn(() => query) };
  return { model, query, repo: new ClienteMongoRepository(model) };
}

describe('ClienteMongoRepository · listar', () => {
  it('sin texto solo filtra por activos; ordena por nombre y topa', async () => {
    const { model, query, repo } = conFind();
    await repo.listar({ incluirInactivos: false }, 200);
    expect(model.find.mock.calls[0][0]).toEqual({ active: true });
    expect(query.sort).toHaveBeenCalledWith({ name: 1 });
    expect(query.limit).toHaveBeenCalledWith(200);
  });

  it('puede incluir los inactivos', async () => {
    const { model, repo } = conFind();
    await repo.listar({ incluirInactivos: true }, 200);
    expect(model.find.mock.calls[0][0].active).toBeUndefined();
  });

  it('busca por nombre, documento y teléfono sin distinguir mayúsculas', async () => {
    const { model, repo } = conFind();
    await repo.listar({ busqueda: 'ana', incluirInactivos: false }, 200);
    const f = model.find.mock.calls[0][0];
    expect(f.$or.map((c: any) => Object.keys(c)[0])).toEqual(['name', 'docNumber', 'phone']);
    expect(f.$or[0].name.flags).toContain('i');
  });

  it('escapa los metacaracteres: el texto se busca literal y sin recortes al final', async () => {
    const { model, repo } = conFind();
    await repo.listar({ busqueda: '  Pérez (h)  ', incluirInactivos: false }, 200);
    const rx: RegExp = model.find.mock.calls[0][0].$or[0].name;
    expect(rx.source).toBe('Pérez \\(h\\)');
    expect(rx.test('Comercial Pérez (h) SAS')).toBe(true);
    expect(rx.test('Pérez h')).toBe(false);
  });

  it('un patrón que colgaría el servidor se trata como texto plano', async () => {
    const { model, repo } = conFind();
    await repo.listar({ busqueda: '(a+)+$', incluirInactivos: false }, 200);
    const rx: RegExp = model.find.mock.calls[0][0].$or[0].name;
    const inicio = Date.now();
    expect(rx.test('a'.repeat(40))).toBe(false);
    expect(Date.now() - inicio).toBeLessThan(1_000);
  });
});

describe('ClienteMongoRepository · escritura', () => {
  const lista = id();

  it('crear guarda priceListId como ObjectId (el esquema lo deja Mixed) y devuelve cadenas', async () => {
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };
    const r = await new ClienteMongoRepository(model).crear({
      name: 'Ana',
      docType: 'CC',
      docNumber: '1',
      creditLimit: 0,
      active: true,
      priceListId: lista.toString(),
    });
    const guardado = model.create.mock.calls[0][0];
    expect(guardado.priceListId).toBeInstanceOf(Types.ObjectId);
    expect(guardado.priceListId.equals(lista)).toBe(true);
    expect(r.priceListId).toBe(lista.toString());
    expect(r._id).toBe(r.id);
  });

  it('crear sin lista no guarda ObjectId', async () => {
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };
    await new ClienteMongoRepository(model).crear({ name: 'Ana', docType: 'CC', docNumber: '1', creditLimit: 0, active: true });
    expect(model.create.mock.calls[0][0].priceListId).toBeUndefined();
  });

  it('crear traduce el E11000 a ClienteDuplicadoError', async () => {
    const model: any = { create: vi.fn(async () => { throw duplicado; }) };
    await expect(
      new ClienteMongoRepository(model).crear({ name: 'A', docType: 'CC', docNumber: '1', creditLimit: 0, active: true }),
    ).rejects.toBeInstanceOf(ClienteDuplicadoError);
  });

  it('actualizar: lo presente se aplica, null quita el campo, la lista va como ObjectId', async () => {
    const c = doc({ _id: id(), name: 'A', phone: '300', priceListId: id() });
    const model: any = { findById: vi.fn(() => exec(c)) };
    const repo = new ClienteMongoRepository(model);

    await repo.actualizar(String(c._id), { name: 'B', phone: null, email: undefined, priceListId: lista.toString() });

    expect((c as any).name).toBe('B');
    expect((c as any).phone).toBeUndefined();
    expect('email' in c).toBe(false);
    expect((c as any).priceListId).toBeInstanceOf(Types.ObjectId);
    expect((c as any).priceListId.equals(lista)).toBe(true);

    await repo.actualizar(String(c._id), { priceListId: null });
    expect((c as any).priceListId).toBeUndefined();
    expect(c.save).toHaveBeenCalledTimes(2);
  });

  it('un id inválido no consulta', async () => {
    const model: any = { findById: vi.fn() };
    const repo = new ClienteMongoRepository(model);
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(await repo.actualizar('x', { active: false })).toBeNull();
    expect(model.findById).not.toHaveBeenCalled();
  });
});
