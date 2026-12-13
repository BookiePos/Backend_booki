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

import { RoleMongoRepository } from './role.mongo-repository';

/**
 * Los upserts de roles de sistema son delicados: el `$setOnInsert` no debe
 * pisar un rol existente y el `$set` va solo por `key` (la clave única) para
 * que el upsert encuentre la fila que existe en vez de intentar insertarla.
 */
describe('RoleMongoRepository · roles de sistema', () => {
  const exec = (v: unknown) => ({ exec: () => Promise.resolve(v) });
  let model: any;
  let repo: RoleMongoRepository;
  const def = {
    key: 'contador',
    name: 'Contador',
    description: 'd',
    permissions: ['finance.view'],
    isSystem: true,
  };

  beforeEach(() => {
    model = { updateOne: vi.fn(() => exec({})) };
    repo = new RoleMongoRepository(model as never);
  });

  it('insertar si falta usa $setOnInsert con upsert, filtrando solo por clave', async () => {
    await repo.insertSystemRoleIfMissing(def);

    expect(model.updateOne).toHaveBeenCalledWith(
      { key: 'contador' },
      {
        $setOnInsert: {
          name: 'Contador',
          description: 'd',
          permissions: ['finance.view'],
          isSystem: true,
        },
      },
      { upsert: true },
    );
  });

  it('perder la carrera por clave única (11000) no es un error', async () => {
    model.updateOne.mockReturnValue({
      exec: () => Promise.reject(Object.assign(new Error('dup'), { code: 11000 })),
    });

    await expect(repo.insertSystemRoleIfMissing(def)).resolves.toBeUndefined();
  });

  it('cualquier otro error se propaga', async () => {
    model.updateOne.mockReturnValue({ exec: () => Promise.reject(new Error('caída')) });

    await expect(repo.insertSystemRoleIfMissing(def)).rejects.toThrow('caída');
  });

  it('refrescar un rol de sistema hace upsert con $set, filtrando solo por clave', async () => {
    await repo.upsertSystemRole(def);

    expect(model.updateOne).toHaveBeenCalledWith(
      { key: 'contador' },
      {
        $set: {
          name: 'Contador',
          description: 'd',
          permissions: ['finance.view'],
          isSystem: true,
        },
      },
      { upsert: true },
    );
  });
});
