import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { CuentaTesoreriaPgRepository } from './cuenta-tesoreria.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';

describe('CuentaTesoreriaPgRepository', () => {
  let base: BasePrueba;
  let repo: CuentaTesoreriaPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new CuentaTesoreriaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nueva = (extra: Partial<Parameters<CuentaTesoreriaPgRepository['crear']>[0]> = {}) => ({
    sedeId: null,
    name: 'Bancolombia',
    type: 'bank' as const,
    openingBalance: 0,
    active: true,
    autoMethods: [],
    ...extra,
  });

  it('con alcance de sedes trae las suyas y las consolidadas (sin sede), por nombre', async () => {
    await enA(async () => {
      await repo.crear(nueva({ name: 'Zeta', sedeId: SEDE }));
      await repo.crear(nueva({ name: 'Beta', sedeId: SEDE2 }));
      await repo.crear(nueva({ name: 'Alfa' }));
      expect((await repo.listar([SEDE])).map((c) => c.name)).toEqual(['Alfa', 'Zeta']);
      expect((await repo.listar([])).map((c) => c.name)).toEqual(['Alfa']);
    });
  });

  it('sin alcance (dueño) trae todas', async () => {
    await enA(async () => {
      await repo.crear(nueva({ sedeId: SEDE }));
      await repo.crear(nueva({ sedeId: SEDE2 }));
      await repo.crear(nueva());
      expect(await repo.listar(null)).toHaveLength(3);
    });
  });

  it('las activas por llave se piden por medio o canal', async () => {
    await enA(async () => {
      const n = await repo.crear(nueva({ name: 'Nequi', autoMethods: ['nequi', 'card'] }));
      await repo.crear(nueva({ name: 'Inactiva', autoMethods: ['nequi'], active: false }));
      await repo.crear(nueva({ name: 'Otra', autoMethods: ['card'] }));
      await repo.crear(nueva({ name: 'Manual' }));
      expect((await repo.listarActivasPorLlave('nequi')).map((c) => c.id)).toEqual([n.id]);
      expect(await repo.listarActivasPorLlave('card')).toHaveLength(2);
    });
  });

  it('crear sin sede escribe null; con sede la devuelve como texto; saldo de apertura sin redondear', async () => {
    await enA(async () => {
      const sin = await repo.crear(nueva());
      expect(sin.sedeId).toBeNull();
      expect(sin.id).toMatch(/^[0-9a-f]{24}$/);
      expect(sin._id).toBe(sin.id);
      expect(sin.lastReconciledDate).toBeNull();
      expect(sin.lastReconciledBalance).toBeNull();
      expect(sin.lastReconciledAt).toBeNull();
      const con = await repo.crear(nueva({ sedeId: SEDE, openingBalance: 1_234_567.5, note: ' hola ' }));
      expect(con).toMatchObject({ sedeId: SEDE, openingBalance: 1_234_567.5, note: 'hola' });
    });
  });

  it('actualizar aplica los cambios (incluida la conciliación bancaria); inexistente o inválido es null', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      const cuando = new Date('2026-10-31T12:00:00Z');
      const u = await repo.actualizar(c.id, {
        name: 'Davivienda',
        active: false,
        autoMethods: ['card'],
        lastReconciledDate: '2026-10-31',
        lastReconciledBalance: 250_000,
        lastReconciledAt: cuando,
      });
      expect(u).toMatchObject({ name: 'Davivienda', active: false, autoMethods: ['card'], lastReconciledDate: '2026-10-31', lastReconciledBalance: 250_000 });
      expect(u!.lastReconciledAt).toEqual(cuando);
      expect((await repo.actualizar(c.id, { lastReconciledDate: null }))!.lastReconciledDate).toBeNull();
      expect(await repo.actualizar(nuevoId(), { name: 'x' })).toBeNull();
      expect(await repo.actualizar('x', { name: 'x' })).toBeNull();
      expect(await repo.buscarPorId('x')).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve ni modifica las cuentas de A', async () => {
    const c = await enA(() => repo.crear(nueva({ autoMethods: ['nequi'] })));
    await enB(async () => {
      expect(await repo.listar(null)).toEqual([]);
      expect(await repo.listarActivasPorLlave('nequi')).toEqual([]);
      expect(await repo.buscarPorId(c.id)).toBeNull();
      expect(await repo.actualizar(c.id, { name: 'Hackeada' })).toBeNull();
    });
    expect((await enA(() => repo.buscarPorId(c.id)))?.name).toBe('Bancolombia');
  });

  it('un nombre en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.crear(nueva({ name: '' }))).rejects.toBeInstanceOf(Error);
    });
  });
});
