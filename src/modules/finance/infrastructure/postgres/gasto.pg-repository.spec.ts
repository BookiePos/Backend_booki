import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { RegistroDuplicadoError } from '../../domain/finanzas';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { GastoPgRepository } from './gasto.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';
const CAT = '333333333333333333333333';

describe('GastoPgRepository', () => {
  let base: BasePrueba;
  let repo: GastoPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new GastoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nuevo = (extra: Partial<Parameters<GastoPgRepository['crear']>[0]> = {}) => ({
    sedeId: SEDE,
    categoryId: CAT,
    categoryName: 'Arriendo',
    concept: 'Arriendo local',
    amount: 1_000_000,
    date: '2026-10-01',
    createdByEmail: 'a@b.co',
    ...extra,
  });

  it('el índice único (plantilla, ocurrencia) sale como RegistroDuplicadoError, y deja crear otra ocurrencia', async () => {
    const plantilla = nuevoId();
    await enA(async () => {
      await repo.crear(nuevo({ recurringTemplateId: plantilla, recurringPeriod: '2026-10-01' }));
      await expect(
        repo.crear(nuevo({ recurringTemplateId: plantilla, recurringPeriod: '2026-10-01' })),
      ).rejects.toBeInstanceOf(RegistroDuplicadoError);
      await repo.crear(nuevo({ recurringTemplateId: plantilla, recurringPeriod: '2026-11-01' }));
      // Sin plantilla el índice parcial no aplica: se pueden repetir gastos manuales.
      await repo.crear(nuevo());
      await repo.crear(nuevo());
      expect(await repo.listar({})).toHaveLength(4);
    });
  });

  it('el mismo par (plantilla, ocurrencia) en otra empresa no choca', async () => {
    const plantilla = nuevoId();
    await enA(() => repo.crear(nuevo({ recurringTemplateId: plantilla, recurringPeriod: '2026-10-01' })));
    await enB(() => repo.crear(nuevo({ recurringTemplateId: plantilla, recurringPeriod: '2026-10-01' })));
  });

  it('cualquier otro error de escritura se propaga tal cual (monto negativo viola el check)', async () => {
    await enA(async () => {
      const err = await repo.crear(nuevo({ amount: -1 })).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(RegistroDuplicadoError);
    });
  });

  it('crear devuelve las referencias como texto, los defaults y alias _id', async () => {
    const prov = nuevoId();
    const plantilla = nuevoId();
    const g = await enA(() =>
      repo.crear(nuevo({ supplierId: prov, recurringTemplateId: plantilla, recurringPeriod: '2026-10-01' })),
    );
    expect(g.id).toMatch(/^[0-9a-f]{24}$/);
    expect(g._id).toBe(g.id);
    expect([g.sedeId, g.categoryId, g.supplierId, g.recurringTemplateId]).toEqual([SEDE, CAT, prov, plantilla]);
    expect(g).toMatchObject({ taxAmount: 0, withholdingAmount: 0, status: 'paid', recurring: false, amount: 1_000_000 });
    expect(g.createdAt).toBeInstanceOf(Date);
    const sin = await enA(() => repo.crear(nuevo()));
    expect(sin.recurringTemplateId).toBeNull();
    expect('supplierId' in sin).toBe(false);
  });

  it('listar filtra por sedes, fechas inclusivas y estado, el más reciente primero', async () => {
    await enA(async () => {
      await repo.crear(nuevo({ date: '2026-09-30' }));
      const a = await repo.crear(nuevo({ date: '2026-10-01', concept: 'a' }));
      const b = await repo.crear(nuevo({ date: '2026-10-31', concept: 'b', status: 'payable' }));
      await repo.crear(nuevo({ date: '2026-10-15', sedeId: SEDE2 }));
      await repo.crear(nuevo({ date: '2026-11-01' }));
      const r = await repo.listar({ sedeIds: [SEDE], desde: '2026-10-01', hasta: '2026-10-31' });
      expect(r.map((g) => g.id)).toEqual([b.id, a.id]);
      expect((await repo.listar({ sedeIds: [SEDE], estado: 'payable' })).map((g) => g.id)).toEqual([b.id]);
    });
  });

  it('listar sin sedes (null) no filtra por sede; con lista vacía no trae nada', async () => {
    await enA(async () => {
      await repo.crear(nuevo());
      await repo.crear(nuevo({ sedeId: SEDE2 }));
      expect(await repo.listar({ sedeIds: null })).toHaveLength(2);
      expect(await repo.listar({})).toHaveLength(2);
      expect(await repo.listar({ sedeIds: [] })).toEqual([]);
    });
  });

  it('un empate de fecha y creación se desempata igual siempre: el último creado primero', async () => {
    await enA(async () => {
      const ids: string[] = [];
      for (let i = 0; i < 6; i++) ids.push((await repo.crear(nuevo({ concept: `g${i}` }))).id);
      // Mismo instante de creación para todos: solo `seq` los distingue.
      await base.pg.exec(`update app.finance_expenses set created_at = '2026-10-01T00:00:00Z'`);
      expect((await repo.listar({})).map((g) => g.id)).toEqual([...ids].reverse());
    });
  });

  it('listarParaResultados filtra por categoría y trae solo lo necesario para costear', async () => {
    const otra = nuevoId();
    await enA(async () => {
      const g = await repo.crear(nuevo({ taxAmount: 19_000 }));
      await repo.crear(nuevo({ categoryId: otra }));
      await repo.crear(nuevo({ date: '2026-12-01' }));
      const r = await repo.listarParaResultados({ desde: '2026-10-01', hasta: '2026-10-31', sedeIds: null, categoriaId: CAT });
      expect(r).toEqual([
        { id: g.id, _id: g.id, sedeId: SEDE, categoryId: CAT, categoryName: 'Arriendo', date: '2026-10-01', amount: 1_000_000, taxAmount: 19_000 },
      ]);
      expect(await repo.listarParaResultados({ desde: '2026-10-01', hasta: '2026-10-31', sedeIds: null })).toHaveLength(2);
    });
  });

  it('listarRecurrentes trae los montos de los marcados recurrentes en el rango', async () => {
    await enA(async () => {
      await repo.crear(nuevo({ recurring: true, amount: 5 }));
      await repo.crear(nuevo({ recurring: false, amount: 7 }));
      await repo.crear(nuevo({ recurring: true, amount: 9, date: '2027-01-01' }));
      expect(await repo.listarRecurrentes({ desde: '2026-10-01', hasta: '2026-10-31', sedeIds: [SEDE] })).toEqual([{ amount: 5 }]);
      expect(await repo.listarRecurrentes({ desde: '2026-10-01', hasta: '2026-10-31', sedeIds: [SEDE2] })).toEqual([]);
    });
  });

  it('actualizar con supplierId null lo quita; los demás cambios se asignan', async () => {
    await enA(async () => {
      const g = await repo.crear(nuevo({ supplierId: nuevoId(), amount: 1 }));
      const u = await repo.actualizar(g.id, { supplierId: null, amount: 80_000, note: undefined });
      expect('supplierId' in u!).toBe(false);
      expect(u!.amount).toBe(80_000);
      expect((await repo.actualizar(g.id, {}))!.amount).toBe(80_000);
    });
  });

  it('un id inválido no consulta; eliminar borra', async () => {
    await enA(async () => {
      expect(await repo.buscarPorId('x')).toBeNull();
      expect(await repo.actualizar('x', { amount: 1 })).toBeNull();
      await repo.eliminar('x');
      const g = await repo.crear(nuevo());
      await repo.eliminar(g.id);
      expect(await repo.buscarPorId(g.id)).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve, modifica ni borra los gastos de A', async () => {
    const g = await enA(() => repo.crear(nuevo({ recurring: true })));
    await enB(async () => {
      expect(await repo.listar({})).toEqual([]);
      expect(await repo.buscarPorId(g.id)).toBeNull();
      expect(await repo.actualizar(g.id, { amount: 1 })).toBeNull();
      await repo.eliminar(g.id);
      expect(await repo.listarParaResultados({ desde: '2000-01-01', hasta: '2099-12-31', sedeIds: null })).toEqual([]);
      expect(await repo.listarRecurrentes({ desde: '2000-01-01', hasta: '2099-12-31', sedeIds: null })).toEqual([]);
    });
    expect((await enA(() => repo.buscarPorId(g.id)))?.amount).toBe(1_000_000);
  });

  it('una categoría, un concepto, una fecha o un autor en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      for (const campo of ['categoryName', 'concept', 'date', 'createdByEmail'] as const) {
        const err = await repo.crear(nuevo({ [campo]: '' })).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(RegistroDuplicadoError);
      }
    });
  });
});
