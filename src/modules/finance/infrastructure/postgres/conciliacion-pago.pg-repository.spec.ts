import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { RegistroDuplicadoError } from '../../domain/finanzas';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { ConciliacionPagoPgRepository } from './conciliacion-pago.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';

describe('ConciliacionPagoPgRepository', () => {
  let base: BasePrueba;
  let repo: ConciliacionPagoPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ConciliacionPagoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nueva = (extra: Partial<Parameters<ConciliacionPagoPgRepository['crear']>[0]> = {}) => ({
    sedeId: SEDE,
    date: '2026-10-20',
    channel: 'nequi' as const,
    franchise: '',
    key: 'nequi',
    expected: 100_000,
    tickets: 4,
    statementAmount: 98_000,
    commission: 1_500,
    commissionIva: 285,
    retefuente: 0,
    reteIca: 0,
    reteIva: 0,
    difference: 215,
    status: 'difference' as const,
    source: 'manual' as const,
    createdByEmail: 'a@b.co',
    ...extra,
  });

  it('el índice único (sede, día, canal) sale como RegistroDuplicadoError; otra sede, día o canal no choca', async () => {
    await enA(async () => {
      await repo.crear(nueva());
      await expect(repo.crear(nueva())).rejects.toBeInstanceOf(RegistroDuplicadoError);
      await repo.crear(nueva({ sedeId: SEDE2 }));
      await repo.crear(nueva({ date: '2026-10-21' }));
      await repo.crear(nueva({ key: 'datafono:visa', channel: 'datafono', franchise: 'visa' }));
    });
    await enB(() => repo.crear(nueva()));
  });

  it('crear devuelve ids como texto, alias _id y sin la nota vacía', async () => {
    const c = await enA(() => repo.crear(nueva()));
    expect(c.id).toMatch(/^[0-9a-f]{24}$/);
    expect(c._id).toBe(c.id);
    expect(c).toMatchObject({ sedeId: SEDE, expected: 100_000, difference: 215, status: 'difference' });
    expect('note' in c).toBe(false);
    expect((await enA(() => repo.crear(nueva({ key: 'k2', note: ' con nota ' })))).note).toBe('con nota');
  });

  it('un monto negativo viola el check y no es un duplicado', async () => {
    await enA(async () => {
      const err = await repo.crear(nueva({ commission: -1 })).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(RegistroDuplicadoError);
    });
  });

  it('listarClaves trae solo fecha y canal de lo conciliado en el rango de esa sede', async () => {
    await enA(async () => {
      await repo.crear(nueva());
      await repo.crear(nueva({ date: '2026-12-01' }));
      await repo.crear(nueva({ sedeId: SEDE2 }));
      expect(await repo.listarClaves(SEDE, '2026-10-01', '2026-10-31')).toEqual([{ date: '2026-10-20', key: 'nequi' }]);
    });
  });

  it('listarDelRango trae las de la sede en el rango inclusivo, ordenadas', async () => {
    await enA(async () => {
      await repo.crear(nueva({ date: '2026-10-31', key: 'b' }));
      await repo.crear(nueva({ date: '2026-10-01', key: 'z' }));
      await repo.crear(nueva({ date: '2026-10-01', key: 'a' }));
      await repo.crear(nueva({ date: '2026-11-01' }));
      const r = await repo.listarDelRango(SEDE, '2026-10-01', '2026-10-31');
      expect(r.map((c) => `${c.date}/${c.key}`)).toEqual(['2026-10-01/a', '2026-10-01/z', '2026-10-31/b']);
    });
  });

  it('buscarPorId y eliminar: id inválido no hace nada; eliminar borra y deja volver a conciliar', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      expect(await repo.buscarPorId('x')).toBeNull();
      await repo.eliminar('x');
      expect((await repo.buscarPorId(c.id))?.key).toBe('nequi');
      await repo.eliminar(c.id);
      expect(await repo.buscarPorId(c.id)).toBeNull();
      await repo.crear(nueva());
    });
  });

  it('aislamiento: la empresa B no ve ni borra las conciliaciones de A', async () => {
    const c = await enA(() => repo.crear(nueva()));
    await enB(async () => {
      expect(await repo.listarDelRango(SEDE, '2000-01-01', '2099-12-31')).toEqual([]);
      expect(await repo.listarClaves(SEDE, '2000-01-01', '2099-12-31')).toEqual([]);
      expect(await repo.buscarPorId(c.id)).toBeNull();
      await repo.eliminar(c.id);
    });
    expect(await enA(() => repo.buscarPorId(c.id))).not.toBeNull();
  });

  it('una fecha, una llave o un autor en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      for (const campo of ['date', 'key', 'createdByEmail'] as const) {
        const err = await repo.crear(nueva({ [campo]: '' })).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(RegistroDuplicadoError);
      }
    });
  });
});
