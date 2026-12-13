import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mismo mock que `auth.service.logout.spec.ts`: SWC emite `Object` como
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

import { UnauthorizedException } from '@nestjs/common';
import { AuthService, REFRESH_REUSE_GRACE_MS } from './auth.service';

/**
 * Refrescar la sesión.
 *
 * Ítem 3.2: desactivar a alguien le corta el acceso (el refresh no lo miraba).
 * Ítem 4.9: la rotación es atómica y la reutilización de un refresh ya rotado
 *           se trata como robo.
 * Ítem 3.7: `jti` y `typ` obligatorios en el refresh token.
 *
 * El constructor es: (users, jwt, config, directory, businesses, refreshTokens).
 * La atomicidad del reclamo (el filtro del findOneAndUpdate) se prueba en
 * `refresh-token.mongo-repository.spec.ts`; aquí, la regla que la usa.
 */
describe('AuthService · refrescar la sesión', () => {
  const BUSINESS_ID = '68b0f3c2a1d4e5f6a7b8c9d0';
  const USER_ID = '68b0f3c2a1d4e5f6a7b8c9aa';

  /** Fila de `refresh_tokens` en una "base" en memoria. */
  interface Fila {
    jti: string;
    userId: string;
    expiresAt: Date;
    revoked: boolean;
    rotatedAt?: Date;
  }

  let usuario: any;
  let users: any;
  let jwt: any;
  let filas: Fila[];
  let fila: Fila;
  let refreshTokens: any;
  let service: AuthService;

  beforeEach(() => {
    usuario = {
      id: USER_ID,
      email: 'c@x.com',
      role: 'cashier',
      active: true,
      sedeIds: [],
    };
    users = {
      findById: vi.fn(async () => usuario),
      effectivePermissions: vi.fn(async () => []),
      revokeAllSessions: vi.fn(async () => undefined),
    };
    jwt = {
      verifyAsync: vi.fn(async () => ({
        sub: USER_ID,
        jti: 'j1',
        biz: BUSINESS_ID,
        typ: 'refresh',
      })),
      signAsync: vi.fn(async () => 'token'),
    };
    fila = {
      jti: 'j1',
      userId: USER_ID,
      expiresAt: new Date(Date.now() + 60_000),
      revoked: false,
    };
    filas = [fila];
    refreshTokens = {
      // Atómico por construcción: lee y escribe en el mismo paso síncrono.
      claimForRotation: vi.fn(async (jti: string, userId: string, now: Date) => {
        const f = filas.find(
          (x) =>
            x.jti === jti &&
            x.userId === userId &&
            !x.revoked &&
            x.expiresAt > now,
        );
        if (!f) return false;
        f.revoked = true;
        f.rotatedAt = now;
        return true;
      }),
      findByJti: vi.fn(
        async (jti: string, userId: string) =>
          filas.find((x) => x.jti === jti && x.userId === userId) ?? null,
      ),
      create: vi.fn(async (doc: { jti: string; userId: string; expiresAt: Date }) => {
        filas.push({ ...doc, revoked: false });
      }),
    };
    service = new AuthService(
      users as never,
      jwt as never,
      { get: (k: string) => (k === 'JWT_SECRET' ? 'acceso' : 'refresco') } as never,
      {} as never,
      { findById: vi.fn(async () => null) } as never,
      refreshTokens as never,
      {} as never, // intentos de login: estas pruebas no pasan por login
    );
  });

  // ── Ítem 3.2 ────────────────────────────────────────────────────────────────

  it('un usuario desactivado no renueva su sesión', async () => {
    usuario.active = false;
    await expect(service.refresh('rt')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });

  it('un usuario que ya no existe tampoco (401, no 404)', async () => {
    users.findById = vi.fn(async () => {
      throw new Error('Usuario no encontrado');
    });
    await expect(service.refresh('rt')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('un usuario activo sí la renueva', async () => {
    const tokens = await service.refresh('rt');
    expect(tokens.accessToken).toBe('token');
  });

  // ── Ítem 4.9: rotación atómica ─────────────────────────────────────────────

  it('rota reclamando la fila por {jti, usuario} y la deja revocada por rotación', async () => {
    await service.refresh('rt');
    expect(refreshTokens.claimForRotation).toHaveBeenCalledWith(
      'j1',
      USER_ID,
      expect.any(Date),
    );
    expect(fila.revoked).toBe(true);
    expect(fila.rotatedAt).toBeInstanceOf(Date);
  });

  it('dos refresh simultáneos con el mismo token: solo uno gana', async () => {
    const resultados = await Promise.allSettled([
      service.refresh('rt'),
      service.refresh('rt'),
    ]);
    const ok = resultados.filter((r) => r.status === 'fulfilled');
    expect(ok).toHaveLength(1);
    // Una sola sesión nueva, no dos.
    expect(refreshTokens.create).toHaveBeenCalledTimes(1);
  });

  it('un refresh vencido no rota', async () => {
    fila.expiresAt = new Date(Date.now() - 1);
    await expect(service.refresh('rt')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(refreshTokens.create).not.toHaveBeenCalled();
  });

  it('el refresh de otro usuario no rota (sub y userId deben casar)', async () => {
    fila.userId = '68b0f3c2a1d4e5f6a7b8c9ff';
    await expect(service.refresh('rt')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(refreshTokens.create).not.toHaveBeenCalled();
  });

  // ── Ítem 4.9: detección de reutilización ───────────────────────────────────

  it('reutilizar un refresh rotado hace rato revoca TODAS las sesiones', async () => {
    fila.revoked = true;
    fila.rotatedAt = new Date(Date.now() - REFRESH_REUSE_GRACE_MS - 1_000);
    await expect(service.refresh('rt')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(users.revokeAllSessions).toHaveBeenCalledWith(USER_ID);
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });

  it('dentro del margen de gracia (carrera del frontend) solo responde 401', async () => {
    fila.revoked = true;
    fila.rotatedAt = new Date(Date.now() - 1_000);
    await expect(service.refresh('rt')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(users.revokeAllSessions).not.toHaveBeenCalled();
  });

  it('un refresh revocado por logout (no rotado) no dispara la alarma', async () => {
    fila.revoked = true;
    await expect(service.refresh('rt')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(users.revokeAllSessions).not.toHaveBeenCalled();
  });

  // ── Ítem 3.7: jti y typ ────────────────────────────────────────────────────

  it('un refresh sin jti se rechaza sin tocar la base', async () => {
    jwt.verifyAsync.mockResolvedValue({ sub: USER_ID, biz: BUSINESS_ID });
    await expect(service.refresh('rt')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(refreshTokens.claimForRotation).not.toHaveBeenCalled();
    expect(refreshTokens.findByJti).not.toHaveBeenCalled();
  });

  it('un access token presentado como refresh se rechaza', async () => {
    jwt.verifyAsync.mockResolvedValue({
      sub: USER_ID,
      jti: 'j1',
      biz: BUSINESS_ID,
      typ: 'access',
    });
    await expect(service.refresh('rt')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(refreshTokens.claimForRotation).not.toHaveBeenCalled();
  });

  it('verifica con el secreto de refresh, no con el del access', async () => {
    await service.refresh('rt');
    expect(jwt.verifyAsync.mock.calls[0][1]).toMatchObject({
      secret: 'refresco',
    });
  });

  it('los tokens emitidos llevan typ access / refresh', async () => {
    await service.refresh('rt');
    const [access] = jwt.signAsync.mock.calls[0];
    const [refresh, opts] = jwt.signAsync.mock.calls[1];
    expect(access.typ).toBe('access');
    expect(refresh.typ).toBe('refresh');
    expect(opts.secret).toBe('refresco');
    expect(access.sid).toBe(refresh.jti);
  });
});
