import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { CuentaPagarPgRepository } from './cuenta-pagar.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';
const CAT = '333333333333333333333333';

describe('CuentaPagarPgRepository', () => {
  let base: BasePrueba;
  let repo: CuentaPagarPgRepository;
  const abono = { date: '2026-10-01', amount: 200_000, method: 'cash' as const, userEmail: 'a@b.co' };

  beforeAll(async () => {
    base = await basePrueba();
    repo = new CuentaPagarPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nueva = (extra: Partial<Parameters<CuentaPagarPgRepository['crear']>[0]> = {}) => ({
    sedeId: SEDE,
    supplierName: 'Proveedor',
    issueDate: '2026-09-01',
    dueDate: '2026-10-10',
    amount: 500_000,
    paidAmount: 0,
    status: 'open' as const,
    payments: [],
    createdByEmail: 'a@b.co',
    ...extra,
  });

  it('crear devuelve ids como texto, alias _id y los abonos vacíos', async () => {
    const prov = nuevoId();
    const c = await enA(() => repo.crear(nueva({ supplierId: prov, categoryId: CAT })));
    expect(c.id).toMatch(/^[0-9a-f]{24}$/);
    expect(c._id).toBe(c.id);
    expect([c.sedeId, c.supplierId, c.categoryId]).toEqual([SEDE, prov, CAT]);
    expect(c.payments).toEqual([]);
    expect('docNumber' in c).toBe(false);
  });

  it('el abono es un update atómico condicionado a lo leído: suma el saldo, agrega el abono y fija el estado', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      const r = await repo.abonar(c.id, { paidAmountLeido: 0, abono, estado: 'partial' });
      expect(r).toMatchObject({ id: c.id, _id: c.id, sedeId: SEDE, amount: 500_000, paidAmount: 200_000, status: 'partial' });
      expect(r!.payments).toEqual([abono]);
      const r2 = await repo.abonar(c.id, { paidAmountLeido: 200_000, abono: { ...abono, amount: 300_000, note: 'resto' }, estado: 'paid' });
      expect(r2).toMatchObject({ paidAmount: 500_000, status: 'paid' });
      expect(r2!.payments.map((p) => p.amount)).toEqual([200_000, 300_000]);
      expect(r2!.payments[1]!.note).toBe('resto');
      expect((await repo.buscarPorId(c.id))!.payments).toHaveLength(2);
    });
  });

  it('si la condición no casa (anulada o abono concurrente) devuelve null y no deja abono huérfano', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      await repo.abonar(c.id, { paidAmountLeido: 0, abono, estado: 'partial' });
      expect(await repo.abonar(c.id, { paidAmountLeido: 0, abono, estado: 'partial' })).toBeNull();
      const anulada = await repo.crear(nueva({ status: 'void' }));
      expect(await repo.abonar(anulada.id, { paidAmountLeido: 0, abono, estado: 'partial' })).toBeNull();
      expect((await repo.buscarPorId(c.id))).toMatchObject({ paidAmount: 200_000 });
      expect((await repo.buscarPorId(c.id))!.payments).toHaveLength(1);
      expect((await repo.buscarPorId(anulada.id))!.payments).toEqual([]);
    });
  });

  it('dos abonos a la vez con la misma lectura: solo uno gana (no se paga de más)', async () => {
    const c = await enA(() => repo.crear(nueva()));
    const intento = () => enA(() => repo.abonar(c.id, { paidAmountLeido: 0, abono, estado: 'partial' }));
    const resultados = await Promise.all([intento(), intento(), intento()]);
    expect(resultados.filter((r) => r !== null)).toHaveLength(1);
    const final = await enA(() => repo.buscarPorId(c.id));
    expect(final).toMatchObject({ paidAmount: 200_000 });
    expect(final!.payments).toHaveLength(1);
  });

  it('un monto de abono negativo viola el check y no deja nada a medias', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      await expect(
        repo.abonar(c.id, { paidAmountLeido: 0, abono: { ...abono, amount: -5 }, estado: 'partial' }),
      ).rejects.toBeInstanceOf(Error);
      expect(await repo.buscarPorId(c.id)).toMatchObject({ paidAmount: 0, status: 'open', payments: [] });
    });
  });

  it('un id inválido no consulta y devuelve null', async () => {
    await enA(async () => {
      expect(await repo.abonar('no-es-id', { paidAmountLeido: 0, abono, estado: 'partial' })).toBeNull();
      expect(await repo.buscarPorId('no-es-id')).toBeNull();
    });
  });

  it('listar por vencimiento con filtros de sedes y estado; los abonos vienen incluidos', async () => {
    await enA(async () => {
      const tarde = await repo.crear(nueva({ dueDate: '2026-12-01' }));
      const pronto = await repo.crear(nueva({ dueDate: '2026-10-01', payments: [abono], paidAmount: 200_000, status: 'partial' }));
      await repo.crear(nueva({ sedeId: SEDE2 }));
      const r = await repo.listar({ sedeIds: [SEDE] });
      expect(r.map((c) => c.id)).toEqual([pronto.id, tarde.id]);
      expect(r[0]!.payments).toEqual([abono]);
      expect((await repo.listar({ estado: 'partial' })).map((c) => c.id)).toEqual([pronto.id]);
      expect(await repo.listar({ sedeIds: null })).toHaveLength(3);
      expect(await repo.listar({ sedeIds: [] })).toEqual([]);
    });
  });

  it('las vivas son las abiertas o parciales, de esas sedes, con monto, abonado y vencimiento', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva());
      await repo.crear(nueva({ status: 'paid' }));
      await repo.crear(nueva({ status: 'void' }));
      await repo.crear(nueva({ sedeId: SEDE2, status: 'partial' }));
      expect(await repo.listarVivas([SEDE])).toEqual([{ id: a.id, _id: a.id, amount: 500_000, paidAmount: 0, dueDate: '2026-10-10' }]);
      expect(await repo.listarVivas(null)).toHaveLength(2);
    });
  });

  it('aislamiento: la empresa B no ve ni abona las cuentas de A', async () => {
    const c = await enA(() => repo.crear(nueva()));
    await enB(async () => {
      expect(await repo.listar({})).toEqual([]);
      expect(await repo.listarVivas(null)).toEqual([]);
      expect(await repo.buscarPorId(c.id)).toBeNull();
      expect(await repo.abonar(c.id, { paidAmountLeido: 0, abono, estado: 'partial' })).toBeNull();
    });
    expect(await enA(() => repo.buscarPorId(c.id))).toMatchObject({ paidAmount: 0, payments: [] });
  });

  it('un proveedor, una fecha o un autor en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      for (const campo of ['supplierName', 'issueDate', 'dueDate', 'createdByEmail'] as const) {
        await expect(repo.crear(nueva({ [campo]: '' }))).rejects.toBeInstanceOf(Error);
      }
    });
  });
});
