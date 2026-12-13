import { describe, it, expect, vi, beforeEach } from 'vitest';

// SWC emite `Object` como metadata para los @Prop() con uniones de literales y
// @nestjs/mongoose revienta al importar los esquemas. Mismo patrón que el resto
// de las pruebas.
vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: {
      createForClass: () => ({ index: () => undefined, pre: () => undefined }),
    },
  };
});

import { Types } from 'mongoose';
import { InvitationMongoRepository } from './invitation.mongo-repository';

/**
 * Listar invitaciones muestra QUIÉN invitó, y eso sale de `populate('invitedBy')`.
 *
 * Los modelos se compilan de forma perezosa sobre la conexión de cada empresa,
 * así que "User" puede no existir todavía en ella cuando entra la petición: la
 * pantalla de Usuarios y roles pide usuarios, roles e invitaciones EN PARALELO,
 * y si la de invitaciones llega primero, mongoose lanza MissingSchemaError y el
 * apartado sale en "internal server error" hasta que otra petición compila el
 * modelo. Pasar el modelo explícito a `populate` quita esa carrera.
 */
describe('InvitationMongoRepository', () => {
  const exec = (v: unknown) => ({ exec: () => Promise.resolve(v) });
  let userModel: any;
  let invitationModel: any;
  let populate: any;
  let repo: InvitationMongoRepository;

  function doc(extra: Record<string, unknown> = {}) {
    return {
      id: 'i1',
      email: 'a@x.com',
      role: 'cashier',
      tokenHash: 'h',
      status: 'pending',
      expiresAt: new Date('2027-01-01'),
      createdAt: new Date('2026-12-01'),
      ...extra,
    };
  }

  beforeEach(() => {
    userModel = { modelName: 'User' };
    const query: any = {
      sort: vi.fn(() => query),
      populate: vi.fn(() => query),
      exec: vi.fn().mockResolvedValue([]),
    };
    populate = query.populate;
    invitationModel = {
      find: vi.fn(() => query),
      updateMany: vi.fn(() => exec({})),
      findById: vi.fn(),
      create: vi.fn(),
    };
    repo = new InvitationMongoRepository(invitationModel as never, userModel as never);
    (repo as any).query = query;
  });

  it('pobla `invitedBy` con el modelo inyectado, no por nombre', async () => {
    await repo.listRecent();

    expect(populate).toHaveBeenCalledWith({
      path: 'invitedBy',
      select: 'name',
      model: userModel,
    });
  });

  it('devuelve quién invitó (id y nombre) y las más recientes primero', async () => {
    const uid = new Types.ObjectId();
    (repo as any).query.exec.mockResolvedValue([
      doc({ invitedBy: { _id: uid, name: 'Camila' } }),
      doc({ id: 'i2', invitedBy: null }),
    ]);

    const lista = await repo.listRecent();

    expect(invitationModel.find).toHaveBeenCalledOnce();
    expect((repo as any).query.sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(lista[0]).toMatchObject({ invitedBy: uid.toString(), invitedByName: 'Camila' });
    expect(lista[1]).toMatchObject({ invitedBy: undefined, invitedByName: undefined });
  });

  it('re-invitar revoca solo las pendientes de ese correo', async () => {
    await repo.revokePendingByEmail('a@x.com');

    expect(invitationModel.updateMany).toHaveBeenCalledWith(
      { email: 'a@x.com', status: 'pending' },
      { $set: { status: 'revoked' } },
    );
  });

  it('al crear convierte quién invitó a ObjectId y la deja pendiente', async () => {
    const uid = new Types.ObjectId();
    invitationModel.create.mockResolvedValue(doc());

    await repo.create({
      email: 'a@x.com',
      role: 'cashier',
      tokenHash: 'h',
      expiresAt: new Date(),
      invitedBy: uid.toString(),
    });

    const arg = invitationModel.create.mock.calls[0][0];
    expect(arg.status).toBe('pending');
    expect(arg.invitedBy).toBeInstanceOf(Types.ObjectId);
    expect(String(arg.invitedBy)).toBe(uid.toString());
  });

  it('update escribe solo los campos provistos y devuelve null si no existe', async () => {
    const guardada = { ...doc(), save: vi.fn().mockResolvedValue(undefined) };
    invitationModel.findById.mockReturnValue(exec(guardada));

    const r = await repo.update('i1', { status: 'revoked' });

    expect(guardada.save).toHaveBeenCalledOnce();
    expect(guardada.status).toBe('revoked');
    expect(guardada.tokenHash).toBe('h');
    expect(r?.status).toBe('revoked');

    invitationModel.findById.mockReturnValue(exec(null));
    await expect(repo.update('nada', { status: 'revoked' })).resolves.toBeNull();
  });
});
