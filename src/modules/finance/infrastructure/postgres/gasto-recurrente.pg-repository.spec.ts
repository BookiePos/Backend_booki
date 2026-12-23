import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { GastoRecurrentePgRepository } from './gasto-recurrente.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';
const CAT = '333333333333333333333333';

describe('GastoRecurrentePgRepository', () => {
  let base: BasePrueba;
  let repo: GastoRecurrentePgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new GastoRecurrentePgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nueva = (extra: Partial<Parameters<GastoRecurrentePgRepository['crear']>[0]> = {}) => ({
    sedeId: SEDE,
    categoryId: CAT,
    categoryName: 'Arriendo',
    concept: 'Arriendo',
    amount: 1_000_000,
    taxAmount: 0,
    frequency: 'monthly' as const,
    dayOfMonth: 5,
    startDate: '2026-01-05',
    defaultStatus: 'payable' as const,
    active: true,
    autoGenerate: true,
    createdByEmail: 'a@b.co',
    ...extra,
  });

  it('crear devuelve ids como texto, alias _id y las fechas opcionales en null', async () => {
    const prov = nuevoId();
    await enA(async () => {
      const p = await repo.crear(nueva({ supplierId: prov }));
      expect(p.id).toMatch(/^[0-9a-f]{24}$/);
      expect(p._id).toBe(p.id);
      expect([p.sedeId, p.categoryId, p.supplierId]).toEqual([SEDE, CAT, prov]);
      expect(p.endDate).toBeNull();
      expect(p.lastGeneratedDate).toBeNull();
      expect('supplierId' in (await repo.crear(nueva()))).toBe(false);
    });
  });

  it('un día del mes fuera de 1..28 o un monto negativo violan los checks', async () => {
    await enA(async () => {
      await expect(repo.crear(nueva({ dayOfMonth: 31 }))).rejects.toBeInstanceOf(Error);
      await expect(repo.crear(nueva({ amount: -1 }))).rejects.toBeInstanceOf(Error);
    });
  });

  it('listar: activas primero, por concepto, con filtros de sedes y de activa', async () => {
    await enA(async () => {
      await repo.crear(nueva({ concept: 'Zeta' }));
      await repo.crear(nueva({ concept: 'Beta', active: false }));
      await repo.crear(nueva({ concept: 'Alfa' }));
      await repo.crear(nueva({ concept: 'Otra', sedeId: SEDE2 }));
      expect((await repo.listar({ sedeIds: [SEDE] })).map((p) => p.concept)).toEqual(['Alfa', 'Zeta', 'Beta']);
      expect((await repo.listar({ sedeIds: [SEDE], activa: false })).map((p) => p.concept)).toEqual(['Beta']);
      expect(await repo.listar({})).toHaveLength(4);
      expect(await repo.listar({ sedeIds: [] })).toEqual([]);
    });
  });

  it('listarActivas: solo activas, solo automáticas si se pide, dentro de las sedes', async () => {
    await enA(async () => {
      const auto = await repo.crear(nueva({ concept: 'auto' }));
      const manual = await repo.crear(nueva({ concept: 'manual', autoGenerate: false }));
      await repo.crear(nueva({ concept: 'pausada', active: false }));
      await repo.crear(nueva({ concept: 'otra sede', sedeId: SEDE2 }));
      expect((await repo.listarActivas({ soloAutomaticas: true, sedeIds: [SEDE] })).map((p) => p.id)).toEqual([auto.id]);
      expect((await repo.listarActivas({ sedeIds: [SEDE] })).map((p) => p.id).sort()).toEqual([auto.id, manual.id].sort());
      expect(await repo.listarActivas({})).toHaveLength(3);
    });
  });

  it('actualizar aplica los cambios, quita el proveedor con null y fija lastGeneratedDate', async () => {
    await enA(async () => {
      const p = await repo.crear(nueva({ supplierId: nuevoId() }));
      const u = await repo.actualizar(p.id, { amount: 2, supplierId: null, lastGeneratedDate: '2026-10-05', note: undefined });
      expect(u).toMatchObject({ amount: 2, lastGeneratedDate: '2026-10-05' });
      expect('supplierId' in u!).toBe(false);
      expect((await repo.actualizar(p.id, { lastGeneratedDate: null }))!.lastGeneratedDate).toBeNull();
      expect(await repo.actualizar('x', { amount: 1 })).toBeNull();
      expect(await repo.buscarPorId('x')).toBeNull();
    });
  });

  it('eliminar borra; id inválido no hace nada', async () => {
    await enA(async () => {
      const p = await repo.crear(nueva());
      await repo.eliminar('x');
      await repo.eliminar(p.id);
      expect(await repo.buscarPorId(p.id)).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve, modifica ni borra las plantillas de A', async () => {
    const p = await enA(() => repo.crear(nueva()));
    await enB(async () => {
      expect(await repo.listar({})).toEqual([]);
      expect(await repo.listarActivas({})).toEqual([]);
      expect(await repo.buscarPorId(p.id)).toBeNull();
      expect(await repo.actualizar(p.id, { amount: 1 })).toBeNull();
      await repo.eliminar(p.id);
    });
    expect((await enA(() => repo.buscarPorId(p.id)))?.amount).toBe(1_000_000);
  });

  it('una categoría, un concepto, una fecha o un autor en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      for (const campo of ['categoryName', 'concept', 'startDate', 'createdByEmail'] as const) {
        await expect(repo.crear(nueva({ [campo]: '' }))).rejects.toBeInstanceOf(Error);
      }
    });
  });
});
