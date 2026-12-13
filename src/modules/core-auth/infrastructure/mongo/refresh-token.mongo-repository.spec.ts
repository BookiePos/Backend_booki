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
import { RefreshTokenMongoRepository } from './refresh-token.mongo-repository';

/**
 * La rotación del refresh token es un candado (ítem 4.9): dos refresh
 * simultáneos con el mismo token leían los dos `revoked: false` y emitían los
 * dos sesión. Ahora SOLO uno reclama la fila porque el `findOneAndUpdate` va
 * condicionado a `revoked: false` y a que no haya vencido.
 */
describe('RefreshTokenMongoRepository', () => {
  const USER = '68b0f3c2a1d4e5f6a7b8c9d0';
  const exec = (v: unknown) => ({ exec: () => Promise.resolve(v) });
  let model: any;
  let repo: RefreshTokenMongoRepository;

  beforeEach(() => {
    model = {
      create: vi.fn(async () => ({})),
      findOneAndUpdate: vi.fn(() => exec({ jti: 'j1' })),
      findOne: vi.fn(() => exec(null)),
      updateOne: vi.fn(() => exec({})),
      updateMany: vi.fn(() => exec({})),
    };
    repo = new RefreshTokenMongoRepository(model as never);
  });

  it('rota con un findOneAndUpdate condicionado a {jti, userId, revoked:false, vigente}', async () => {
    const now = new Date('2026-12-13T10:00:00Z');

    await expect(repo.claimForRotation('j1', USER, now)).resolves.toBe(true);

    const [filtro, update] = model.findOneAndUpdate.mock.calls[0];
    expect(filtro.jti).toBe('j1');
    expect(filtro.userId).toBeInstanceOf(Types.ObjectId);
    expect(String(filtro.userId)).toBe(USER);
    expect(filtro.revoked).toBe(false);
    expect(filtro.expiresAt).toEqual({ $gt: now });
    expect(update).toEqual({ $set: { revoked: true, rotatedAt: now } });
  });

  it('si otra petición ya la reclamó (no hay fila que cumpla el filtro) no gana', async () => {
    model.findOneAndUpdate.mockReturnValue(exec(null));

    await expect(repo.claimForRotation('j1', USER, new Date())).resolves.toBe(false);
  });

  it('el cierre de sesión revoca por jti, sin marcar rotación', async () => {
    await repo.revokeByJti('j1');

    expect(model.updateOne).toHaveBeenCalledWith({ jti: 'j1' }, { revoked: true });
  });

  it('revocar todas excluye la sesión que se conserva', async () => {
    await repo.revokeAllForUser(USER, 'jti-actual');
    await repo.revokeAllForUser(USER);

    const [f1, u1] = model.updateMany.mock.calls[0];
    expect(String(f1.userId)).toBe(USER);
    expect(f1.revoked).toBe(false);
    expect(f1.jti).toEqual({ $ne: 'jti-actual' });
    expect(u1).toEqual({ $set: { revoked: true } });
    expect(model.updateMany.mock.calls[1][0].jti).toBeUndefined();
  });

  it('al emitir guarda la fila vigente (no revocada) con el userId como ObjectId', async () => {
    const expiresAt = new Date('2027-01-01');

    await repo.create({ jti: 'j2', userId: USER, expiresAt });

    const arg = model.create.mock.calls[0][0];
    expect(arg).toMatchObject({ jti: 'j2', expiresAt, revoked: false });
    expect(arg.userId).toBeInstanceOf(Types.ObjectId);
  });

  it('findByJti devuelve el registro plano con rotatedAt', async () => {
    const rotatedAt = new Date('2026-12-13T09:00:00Z');
    model.findOne.mockReturnValue(
      exec({
        id: 'r1',
        jti: 'j1',
        userId: new Types.ObjectId(USER),
        expiresAt: new Date('2027-01-01'),
        revoked: true,
        rotatedAt,
      }),
    );

    const fila = await repo.findByJti('j1', USER);

    expect(fila).toMatchObject({ userId: USER, revoked: true, rotatedAt });
  });
});
