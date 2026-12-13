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
import { UserMongoRepository } from './user.mongo-repository';

/**
 * El listado de usuarios NUNCA lleva el hash de la contraseña (se proyecta
 * fuera en la consulta y además se omite del registro), y las ediciones solo
 * tocan lo que se pasa: renombrar no puede pisar la contraseña ni el rol.
 */
describe('UserMongoRepository', () => {
  const exec = (v: unknown) => ({ exec: () => Promise.resolve(v) });
  const SEDE = new Types.ObjectId();
  let model: any;
  let repo: UserMongoRepository;

  const doc = (extra: Record<string, unknown> = {}) => ({
    id: 'u1',
    email: 'a@x.com',
    name: 'Ana',
    role: 'cashier',
    passwordHash: 'secreto',
    extraPermissions: [],
    sedeIds: [SEDE],
    active: true,
    createdAt: new Date('2026-01-01'),
    ...extra,
  });

  beforeEach(() => {
    model = {
      find: vi.fn(),
      findOne: vi.fn(() => exec(null)),
      findById: vi.fn(),
      countDocuments: vi.fn(() => exec(2)),
      create: vi.fn(),
    };
    repo = new UserMongoRepository(model as never);
  });

  it('el listado excluye passwordHash en la consulta y en el registro', async () => {
    const select = vi.fn(() => exec([doc()]));
    model.find.mockReturnValue({ select });

    const lista = await repo.list();

    expect(select).toHaveBeenCalledWith('-passwordHash');
    expect(lista[0]).not.toHaveProperty('passwordHash');
    // Las sedes viajan como texto, no como ObjectId.
    expect(lista[0]!.sedeIds).toEqual([SEDE.toString()]);
  });

  it('los conteos por rol distinguen activos de todos', async () => {
    await repo.countByRole('owner');
    await repo.countActiveByRole('owner');

    expect(model.countDocuments).toHaveBeenNthCalledWith(1, { role: 'owner' });
    expect(model.countDocuments).toHaveBeenNthCalledWith(2, { role: 'owner', active: true });
  });

  it('update escribe solo los campos provistos', async () => {
    const guardado = { ...doc(), save: vi.fn().mockResolvedValue(undefined) };
    model.findById.mockReturnValue(exec(guardado));

    const r = await repo.update('u1', { name: 'Ana María' });

    expect(guardado.save).toHaveBeenCalledOnce();
    expect(guardado.name).toBe('Ana María');
    expect(guardado.passwordHash).toBe('secreto');
    expect(guardado.role).toBe('cashier');
    expect(r?.name).toBe('Ana María');
  });

  it('update convierte las sedes a ObjectId y devuelve null si el usuario no existe', async () => {
    const guardado = { ...doc(), save: vi.fn().mockResolvedValue(undefined) };
    model.findById.mockReturnValue(exec(guardado));
    const otra = new Types.ObjectId().toString();

    await repo.update('u1', { sedeIds: [otra] });
    expect(guardado.sedeIds[0]).toBeInstanceOf(Types.ObjectId);

    model.findById.mockReturnValue(exec(null));
    await expect(repo.update('nadie', { active: false })).resolves.toBeNull();
  });
});
