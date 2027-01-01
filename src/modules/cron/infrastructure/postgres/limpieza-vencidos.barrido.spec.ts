import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness } from '../../../../shared/tenancy/tenant-context';
import { refreshTokens } from '../../../core-auth/infrastructure/postgres/core-auth.schema';
import {
  businesses,
  loginFallos,
  passwordResets,
  registrosPendientes,
} from '../../../control/infrastructure/postgres/control.schema';
import { LimpiezaVencidosBarrido } from './limpieza-vencidos.barrido';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const ahora = new Date('2027-01-10T11:00:00Z');
const hace = (horas: number) => new Date(ahora.getTime() - horas * 3_600_000);

describe('LimpiezaVencidosBarrido', () => {
  let base: BasePrueba;
  let barrido: LimpiezaVencidosBarrido;

  beforeAll(async () => {
    base = await basePrueba();
    barrido = new LimpiezaVencidosBarrido(base.servicio);
  }, 60_000);
  afterEach(async () => {
    vi.unstubAllEnvs();
    await base.vaciar();
  });
  afterAll(() => base.cerrar());

  const sembrar = async () => {
    await base.db.insert(businesses).values(
      [A, B].map((id, i) => ({
        id, name: id, plan: 'basico', tipoNegocio: 'retail', dbName: dbNameForBusiness(id), ownerEmail: 'a@a.co',
        status: i === 0 ? 'active' : 'suspended',
      })) as never,
    );
    const reset = { email: 'a@a.co', businessId: A, dbName: 'x', userId: A, tokenHash: 'h' };
    await base.db.insert(passwordResets).values([
      { ...reset, id: 'r-viejo', expiresAt: hace(25) },
      { ...reset, id: 'r-de-gracia', expiresAt: hace(23) }, // vencido, pero el TTL daba un día más
    ]);
    await base.db.insert(registrosPendientes).values([
      { id: 'p-viejo', email: 'a@a.co', tipo: 'confirmacion', expiresAt: hace(1) },
      { id: 'p-vivo', email: 'b@a.co', tipo: 'confirmacion', expiresAt: hace(-1) },
    ]);
    await base.db.insert(loginFallos).values([
      { id: 'viejo', hits: 5, hasta: hace(1) },
      { id: 'vivo', hits: 5, hasta: hace(-1) },
    ]);
    await base.db.insert(refreshTokens).values(
      [A, B].flatMap((businessId) => [
        { id: `v-${businessId}`, businessId, jti: 'viejo', userId: A, expiresAt: hace(1) },
        { id: `k-${businessId}`, businessId, jti: 'vivo', userId: A, expiresAt: hace(-1) },
      ]),
    );
  };

  it('borra solo lo vencido, en todas las empresas (también las suspendidas)', async () => {
    await sembrar();
    expect(await barrido.barrer({ ahora })).toEqual({
      estado: 'ok',
      cifras: { resets: 1, registros: 1, fallosLogin: 1, tokens: 2, empresas: 2, procesadas: 2, pendientes: 0, fallidas: 0 },
    });
    expect((await base.db.select().from(passwordResets)).map((f) => f.id)).toEqual(['r-de-gracia']);
    expect((await base.db.select().from(registrosPendientes)).map((f) => f.id)).toEqual(['p-vivo']);
    expect((await base.db.select().from(loginFallos)).map((f) => f.id)).toEqual(['vivo']);
    expect((await base.db.select().from(refreshTokens)).map((f) => f.jti)).toEqual(['vivo', 'vivo']);
  });

  it('sin tiempo deja empresas pendientes sin marcar error', async () => {
    await sembrar();
    const r = await barrido.barrer({ ahora, hasta: 0 });
    expect(r).toMatchObject({ estado: 'ok', cifras: { tokens: 0, pendientes: 2 } });
  });

  it('un fallo de la base se devuelve, no se lanza', async () => {
    const roto = new LimpiezaVencidosBarrido({ control: () => Promise.reject(new Error('caída')) } as never);
    await expect(roto.barrer({ ahora })).resolves.toEqual({ estado: 'error', detalle: 'caída' });
  });

  it('solo aplica con el motor Postgres', () => {
    vi.stubEnv('BD_MOTOR', 'mongo');
    expect(barrido.aplica()).toBe(false);
    vi.stubEnv('BD_MOTOR', 'postgres');
    expect(barrido.aplica()).toBe(true);
  });
});
