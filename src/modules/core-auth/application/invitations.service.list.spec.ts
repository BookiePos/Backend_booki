import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mismo mock que `invitations.service.tenant.spec.ts`: SWC emite `Object` como
// metadata para los @Prop() con uniones de literales y @nestjs/mongoose revienta
// al importar los esquemas.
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

import { InvitationsService } from './invitations.service';

/**
 * Listar invitaciones muestra QUIÉN invitó. El nombre lo resuelve el
 * repositorio (en Mongo, con `populate` y el modelo de usuarios explícito: ver
 * `invitation.mongo-repository.spec.ts`); el servicio solo lo pasa a la vista
 * junto con el nombre legible del rol.
 */
describe('InvitationsService · listado', () => {
  const ahora = new Date('2026-12-13T10:00:00Z');
  let service: InvitationsService;

  // El servicio decide «vencida» contra el reloj real: sin fijarlo, la prueba
  // empezó a fallar en cuanto pasó el día de vigencia de la invitación.
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(ahora);
    const invitationRepo = {
      listRecent: vi.fn().mockResolvedValue([
        {
          id: 'i1',
          email: 'a@x.com',
          role: 'cashier',
          tokenHash: 'h1',
          status: 'pending',
          expiresAt: new Date(ahora.getTime() + 86_400_000),
          createdAt: ahora,
          invitedBy: 'u1',
          invitedByName: 'Camila',
        },
        {
          id: 'i2',
          email: 'b@x.com',
          role: 'borrado',
          tokenHash: 'h2',
          status: 'accepted',
          expiresAt: ahora,
          createdAt: ahora,
        },
      ]),
    };
    service = new InvitationsService(
      invitationRepo as never,
      {} as never,
      { list: vi.fn().mockResolvedValue([{ key: 'cashier', name: 'Cajero' }]) } as never,
      {} as never,
      {} as never,
      { get: () => undefined } as never,
      { findById: async () => null } as never, // businesses: list() no lo usa
      { exists: async () => false } as never, // directorio global
    );
  });

  it('muestra quién invitó y el nombre del rol, sin exponer el hash del token', async () => {
    const vista = await service.list();

    expect(vista[0]).toMatchObject({
      id: 'i1',
      roleName: 'Cajero',
      invitedByName: 'Camila',
      status: 'pending',
    });
    expect(vista[0]).not.toHaveProperty('tokenHash');
  });

  it('un rol que ya no existe se muestra con su clave', async () => {
    const vista = await service.list();

    expect(vista[1]).toMatchObject({ roleName: 'borrado', invitedByName: undefined });
  });
});
