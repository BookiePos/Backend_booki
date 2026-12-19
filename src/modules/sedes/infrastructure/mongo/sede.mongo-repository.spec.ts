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

import { SedeCodigoDuplicadoError } from '../../domain/sede';
import { SedeMongoRepository } from './sede.mongo-repository';

const ID = '68b0f3c2a1d4e5f6a7b8c9d0';

/** Documento de Mongoose mínimo: `toObject`, `set` y `save`. */
function docDe(obj: Record<string, unknown>) {
  const doc: any = {
    code: 'A',
    ...obj,
    toObject: () => ({ ...obj }),
    set: vi.fn((k: string, v: unknown) => {
      doc[k] = v;
    }),
    save: vi.fn(async () => undefined),
  };
  return doc;
}

/** Consulta encadenable que termina en `exec`. */
function consulta<T>(resultado: T) {
  const q: any = { select: vi.fn(() => q), sort: vi.fn(() => q), lean: vi.fn(() => q), exec: async () => resultado };
  return q;
}

const claves = {
  numero: '1',
  claveTecnica: 'EN-CLARO', // secretos-ok
  claveTecnicaCifrada: { iv: 'i', tag: 't', data: 'd', v: 1 },
  tieneClaveTecnica: true,
};

describe('SedeMongoRepository', () => {
  it('buscarPorId: id inválido es null sin consultar la base', async () => {
    const model: any = { findById: vi.fn() };
    expect(await new SedeMongoRepository(model).buscarPorId('no-es-un-id')).toBeNull();
    expect(model.findById).not.toHaveBeenCalled();
  });

  it('buscarPorId: entrega objeto plano con id string y SIN la clave técnica', async () => {
    const _id = new Types.ObjectId(ID);
    const emisorId = new Types.ObjectId();
    const model: any = {
      findById: vi.fn(() =>
        consulta(docDe({ _id, emisorId, name: 'Centro', resolucionFe: claves, resolucionesFe: [claves] })),
      ),
    };
    const sede = await new SedeMongoRepository(model).buscarPorId(ID);
    expect(sede).toMatchObject({ id: ID, _id: ID, emisorId: String(emisorId), name: 'Centro' });
    expect(sede!.resolucionFe).toEqual({ numero: '1', tieneClaveTecnica: true });
    expect(sede!.resolucionesFe![0]).not.toHaveProperty('claveTecnicaCifrada');
    expect(JSON.stringify(sede)).not.toContain('EN-CLARO');
  });

  it('buscarPorId con claves: pide el select de claves y las conserva', async () => {
    const q = consulta(docDe({ _id: new Types.ObjectId(ID), resolucionFe: claves }));
    const model: any = { findById: vi.fn(() => q) };
    const sede = await new SedeMongoRepository(model).buscarPorId(ID, { conClaves: true });
    expect(q.select).toHaveBeenCalledWith(expect.stringContaining('+resolucionFe.claveTecnicaCifrada'));
    expect(sede!.resolucionFe!.claveTecnicaCifrada).toEqual(claves.claveTecnicaCifrada);
    // Legible por su nombre, pero ni el JSON ni un spread la arrastran.
    expect(JSON.stringify(sede)).not.toContain('EN-CLARO');
    expect({ ...sede!.resolucionFe }).not.toHaveProperty('claveTecnicaCifrada');
  });

  it('listar: sin la imagen del QR, por código, y con el alcance como $in', async () => {
    const q = consulta([docDe({ _id: new Types.ObjectId(ID), name: 'A' })]);
    const model: any = { find: vi.fn(() => q) };
    const r = await new SedeMongoRepository(model).listar([ID]);
    expect(model.find).toHaveBeenCalledWith({ _id: { $in: [ID] } });
    expect(q.select).toHaveBeenCalledWith('-cobroDigital.qrImagen');
    expect(q.sort).toHaveBeenCalledWith({ code: 1 });
    expect(r[0]!.id).toBe(ID);
    await new SedeMongoRepository(model).listar(null);
    expect(model.find).toHaveBeenLastCalledWith({});
  });

  it('contarActivas cuenta todo menos lo marcado inactivo', async () => {
    const model: any = { countDocuments: vi.fn(() => ({ exec: async () => 3 })) };
    expect(await new SedeMongoRepository(model).contarActivas()).toBe(3);
    expect(model.countDocuments).toHaveBeenCalledWith({ active: { $ne: false } });
  });

  it('listarConNitSalvo: excluye la sede, exige NIT y devuelve ids string', async () => {
    const q = consulta([{ _id: new Types.ObjectId(ID), name: 'Norte', nit: '900' }]);
    const model: any = { find: vi.fn(() => q) };
    const r = await new SedeMongoRepository(model).listarConNitSalvo('68b0f3c2a1d4e5f6a7b8c9d1');
    expect(model.find).toHaveBeenCalledWith({ _id: { $ne: '68b0f3c2a1d4e5f6a7b8c9d1' }, nit: { $gt: '' } });
    expect(r).toEqual([{ id: ID, name: 'Norte', nit: '900' }]);
  });

  it('crear: fija el _id pedido y traduce el índice único a un error de dominio', async () => {
    const model: any = {
      create: vi.fn(async (d: any) => docDe({ ...d })),
    };
    const repo = new SedeMongoRepository(model);
    const sede = await repo.crear(ID, { id: ID, code: 'N', name: 'Norte' });
    expect(String(model.create.mock.calls[0][0]._id)).toBe(ID);
    expect(sede.id).toBe(ID);
    model.create.mockRejectedValueOnce({ code: 11000 });
    await expect(repo.crear(ID, { id: ID, code: 'N', name: 'Norte' })).rejects.toBeInstanceOf(
      SedeCodigoDuplicadoError,
    );
    model.create.mockRejectedValueOnce(new Error('sin conexión'));
    await expect(repo.crear(ID, { id: ID, code: 'N', name: 'Norte' })).rejects.toThrow('sin conexión');
  });

  it('guardar: aplica cada campo (undefined borra), guarda y traduce el duplicado', async () => {
    const doc = docDe({ _id: new Types.ObjectId(ID), code: 'A' });
    const model: any = { findById: vi.fn(() => consulta(doc)) };
    const repo = new SedeMongoRepository(model);
    const r = await repo.guardar(ID, { name: 'Nueva', address: undefined });
    expect(doc.set).toHaveBeenCalledWith('name', 'Nueva');
    expect(doc.set).toHaveBeenCalledWith('address', undefined);
    expect(doc.save).toHaveBeenCalledOnce();
    expect(r!.id).toBe(ID);
    doc.save.mockRejectedValueOnce({ code: 11000 });
    await expect(repo.guardar(ID, { code: 'B' })).rejects.toBeInstanceOf(SedeCodigoDuplicadoError);
  });

  it('guardar: emisorId se guarda como ObjectId (el esquema lo deja Mixed y no convierte)', async () => {
    const doc = docDe({ _id: new Types.ObjectId(ID), code: 'A' });
    const model: any = { findById: vi.fn(() => consulta(doc)) };
    const emisor = new Types.ObjectId().toString();
    await new SedeMongoRepository(model).guardar(ID, { emisorId: emisor });
    const [, valor] = doc.set.mock.calls.find(([campo]: [string]) => campo === 'emisorId')!;
    expect(valor).toBeInstanceOf(Types.ObjectId);
    expect(String(valor)).toBe(emisor);
  });

  it('guardar: sede inexistente o id inválido es null', async () => {
    const model: any = { findById: vi.fn(() => consulta(null)) };
    const repo = new SedeMongoRepository(model);
    expect(await repo.guardar(ID, {})).toBeNull();
    expect(await repo.guardar('xx', {})).toBeNull();
  });

  it('guardarResolucion: la de factura va en resolucionFe y las demás reemplazan a la de su tipo', async () => {
    const doc = docDe({
      _id: new Types.ObjectId(ID),
      resolucionesFe: [{ tipoDocumento: 'pos', prefijo: 'P' }, { tipoDocumento: 'credit_note', prefijo: 'NC' }],
    });
    const q = consulta(doc);
    const model: any = { findById: vi.fn(() => q) };
    const repo = new SedeMongoRepository(model);
    await repo.guardarResolucion(ID, 'invoice', { numero: '9' });
    expect(doc.resolucionFe).toEqual({ numero: '9' });
    await repo.guardarResolucion(ID, 'pos', { tipoDocumento: 'pos', prefijo: 'P2' });
    expect(doc.resolucionesFe).toEqual([
      { tipoDocumento: 'credit_note', prefijo: 'NC' },
      { tipoDocumento: 'pos', prefijo: 'P2' },
    ]);
    expect(q.select).toHaveBeenCalledWith(expect.stringContaining('+resolucionesFe.claveTecnica'));
    expect(doc.save).toHaveBeenCalledTimes(2);
  });
});
