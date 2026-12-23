import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import type { NuevoMovimientoCaja } from '../../domain/caja';
import { cajaMovements } from './caja.schema';
import { MovimientoCajaPgRepository } from './movimiento-caja.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SESION = '333333333333333333333333';
const SEDE = '111111111111111111111111';

const mov = (o: Partial<NuevoMovimientoCaja> = {}): NuevoMovimientoCaja => ({
  sessionId: SESION,
  sedeId: SEDE,
  type: 'in',
  amount: 5000,
  userId: 'u1',
  userEmail: 'cajero@x.co',
  ...o,
});

describe('MovimientoCajaPgRepository', () => {
  let base: BasePrueba;
  let repo: MovimientoCajaPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new MovimientoCajaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('registrar guarda el movimiento y lo devuelve plano, con ids como texto y texto recortado', async () => {
    const m = await enA(() => repo.registrar(mov({ type: 'sangria', amount: 20000, reason: ' seguridad ', note: ' n ', userName: 'Camila' })));
    expect(m).toMatchObject({ sessionId: SESION, sedeId: SEDE, type: 'sangria', amount: 20000, reason: 'seguridad', note: 'n', userName: 'Camila' });
    expect(m.id).toMatch(/^[0-9a-f]{24}$/);
    expect(m._id).toBe(m.id);
    expect(m.createdAt).toBeInstanceOf(Date);
    const sin = await enA(() => repo.registrar(mov()));
    expect(sin.reason).toBeUndefined();
    expect(sin.userName).toBeUndefined();
  });

  it('listarDeSesion: solo los del turno, el más reciente primero', async () => {
    const sembrar = (id: string, sesion: string, at: string) =>
      base.db.insert(cajaMovements).values({ id, businessId: A, sessionId: sesion, sedeId: SEDE, type: 'in', amount: 1, userId: 'u', userEmail: 'e', createdAt: new Date(at) });
    await sembrar('000000000000000000000001', SESION, '2026-09-10T10:00:00Z');
    await sembrar('000000000000000000000002', SESION, '2026-09-10T12:00:00Z');
    await sembrar('000000000000000000000003', SESION, '2026-09-10T11:00:00Z');
    await sembrar('000000000000000000000004', '444444444444444444444444', '2026-09-10T13:00:00Z');
    const r = await enA(() => repo.listarDeSesion(SESION));
    expect(r.map((x) => x.id)).toEqual(['000000000000000000000002', '000000000000000000000003', '000000000000000000000001']);
    expect(await enA(() => repo.listarDeSesion('555555555555555555555555'))).toEqual([]);
  });

  it('aislamiento: la empresa B no ve los movimientos de A', async () => {
    await enA(() => repo.registrar(mov()));
    expect(await en(B, () => repo.listarDeSesion(SESION))).toEqual([]);
    await en(B, () => repo.registrar(mov({ amount: 1 })));
    expect(await enA(() => repo.listarDeSesion(SESION))).toHaveLength(1);
    expect(await en(B, () => repo.listarDeSesion(SESION))).toHaveLength(1);
  });

  it('un usuario en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.registrar(mov({ userId: '' }))).rejects.toBeInstanceOf(Error);
      await expect(repo.registrar(mov({ userEmail: '' }))).rejects.toBeInstanceOf(Error);
    });
  });
});
