import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { PresupuestoPgRepository } from './presupuesto.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';
const CAT = '333333333333333333333333';

describe('PresupuestoPgRepository', () => {
  let base: BasePrueba;
  let repo: PresupuestoPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new PresupuestoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const linea = { categoryId: CAT, categoryName: 'Arriendo', kind: 'expense' as const, monthly: Array(12).fill(1) as number[] };
  const nuevo = (extra: Partial<Parameters<PresupuestoPgRepository['crear']>[0]> = {}) => ({
    name: '2026',
    fiscalYear: 2026,
    sedeId: null,
    scenario: 'base' as const,
    status: 'draft' as const,
    lines: [linea],
    createdByEmail: 'a',
    ...extra,
  });

  it('las líneas se guardan y salen con la categoría como texto', async () => {
    await enA(async () => {
      const p = await repo.crear(nuevo());
      expect(p.id).toMatch(/^[0-9a-f]{24}$/);
      expect(p._id).toBe(p.id);
      expect(p.sedeId).toBeNull();
      expect(p.lines).toEqual([linea]);
      expect((await repo.buscarPorId(p.id))!.lines[0]!.categoryId).toBe(CAT);
    });
  });

  it('listar con alcance trae los de sus sedes y los consolidados, del año más reciente y por nombre', async () => {
    await enA(async () => {
      await repo.crear(nuevo({ name: 'B', fiscalYear: 2025, sedeId: SEDE }));
      await repo.crear(nuevo({ name: 'B', sedeId: SEDE }));
      await repo.crear(nuevo({ name: 'A' }));
      await repo.crear(nuevo({ name: 'Otra sede', sedeId: SEDE2 }));
      expect((await repo.listar({ sedeIds: [SEDE] })).map((p) => `${p.fiscalYear}${p.name}`)).toEqual(['2026A', '2026B', '2025B']);
      expect((await repo.listar({ sedeIds: [SEDE], fiscalYear: 2025 })).map((p) => p.name)).toEqual(['B']);
      expect(await repo.listar({ sedeIds: null })).toHaveLength(4);
      expect((await repo.listar({ sedeIds: [] })).map((p) => p.name)).toEqual(['A']);
    });
  });

  it('actualizar aplica nombre, escenario, estado y líneas; sin cambios no altera', async () => {
    await enA(async () => {
      const p = await repo.crear(nuevo());
      const otra = { ...linea, categoryId: nuevoId(), monthly: Array(12).fill(5) as number[] };
      const u = await repo.actualizar(p.id, { name: 'Nuevo', scenario: 'optimista', status: 'active', lines: [otra] });
      expect(u).toMatchObject({ name: 'Nuevo', scenario: 'optimista', status: 'active' });
      expect(u!.lines).toEqual([otra]);
      expect((await repo.actualizar(p.id, {}))!.name).toBe('Nuevo');
      expect(await repo.actualizar(nuevoId(), { name: 'x' })).toBeNull();
      expect(await repo.actualizar('x', { name: 'x' })).toBeNull();
    });
  });

  it('eliminar borra; id inválido no hace nada', async () => {
    await enA(async () => {
      const p = await repo.crear(nuevo());
      await repo.eliminar('x');
      await repo.eliminar(p.id);
      expect(await repo.buscarPorId(p.id)).toBeNull();
      expect(await repo.buscarPorId('x')).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve, modifica ni borra los presupuestos de A', async () => {
    const p = await enA(() => repo.crear(nuevo()));
    await enB(async () => {
      expect(await repo.listar({ sedeIds: null })).toEqual([]);
      expect(await repo.buscarPorId(p.id)).toBeNull();
      expect(await repo.actualizar(p.id, { name: 'Hackeado' })).toBeNull();
      await repo.eliminar(p.id);
    });
    expect((await enA(() => repo.buscarPorId(p.id)))?.name).toBe('2026');
  });

  it('un nombre o un autor en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.crear(nuevo({ name: '' }))).rejects.toBeInstanceOf(Error);
      await expect(repo.crear(nuevo({ createdByEmail: '' }))).rejects.toBeInstanceOf(Error);
    });
  });
});
