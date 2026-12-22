import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';

import { CuentaContablePgRepository } from './cuenta-contable.pg-repository';
import { ledgerAccounts } from './core-ledger.schema';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const plan = [
  { code: '1105', name: 'Caja', type: 'asset' as const },
  { code: '2408', name: 'IVA por pagar', type: 'liability' as const },
  { code: '2495', name: 'INC por pagar', type: 'liability' as const },
];

describe('CuentaContablePgRepository', () => {
  let base: BasePrueba;
  let repo: CuentaContablePgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new CuentaContablePgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('siembra solo lo que falta y nunca pisa una cuenta existente', async () => {
    await base.db.insert(ledgerAccounts).values({ id: '000000000000000000000001', businessId: A, code: '1105', name: 'Mi caja', type: 'asset', system: false, active: false });
    await enA(() => repo.asegurarPlanBase(plan));
    const todas = await enA(() => repo.listar());
    expect(todas.map((c) => c.code)).toEqual(['1105', '2408', '2495']);
    const caja = todas[0]!;
    expect(caja).toMatchObject({ name: 'Mi caja', system: false, active: false });
    expect(todas[1]).toMatchObject({ system: true, active: true });
  });

  it('es idempotente: sembrar dos veces (o a la vez) no duplica ni falla', async () => {
    await Promise.all([enA(() => repo.asegurarPlanBase(plan)), enA(() => repo.asegurarPlanBase(plan))]);
    await enA(() => repo.asegurarPlanBase(plan));
    expect(await enA(() => repo.listar())).toHaveLength(3);
    await enA(() => repo.asegurarPlanBase([]));
  });

  it('existe, buscarPorCodigos y crear devuelven tipos planos con id como texto', async () => {
    expect(await enA(() => repo.existe('9999'))).toBe(false);
    const c = await enA(() => repo.crear({ code: '519999', name: 'Otros', type: 'expense', system: false, active: true }));
    expect(c.id).toMatch(/^[0-9a-f]{24}$/);
    expect(c._id).toBe(c.id);
    expect(c).toMatchObject({ code: '519999', name: 'Otros', type: 'expense', system: false, active: true });
    expect(await enA(() => repo.existe('519999'))).toBe(true);
    expect((await enA(() => repo.buscarPorCodigos(['519999', 'nada']))).map((x) => x.code)).toEqual(['519999']);
    expect(await enA(() => repo.buscarPorCodigos([]))).toEqual([]);
  });

  it('el código es único por empresa: crear repetido falla', async () => {
    await enA(() => repo.crear({ code: '5', name: 'x', type: 'expense', system: false, active: true }));
    await expect(enA(() => repo.crear({ code: '5', name: 'y', type: 'expense', system: false, active: true }))).rejects.toThrow();
  });

  it('listar ordena por código en orden binario', async () => {
    await enA(() => repo.asegurarPlanBase([{ code: 'b1', name: 'x', type: 'asset' }, { code: 'B2', name: 'x', type: 'asset' }, { code: '10', name: 'x', type: 'asset' }]));
    expect((await enA(() => repo.listar())).map((c) => c.code)).toEqual(['10', 'B2', 'b1']);
  });

  it('aislamiento: la empresa B tiene su propio plan y no ve el de A', async () => {
    await enA(() => repo.asegurarPlanBase(plan));
    expect(await en(B, () => repo.listar())).toEqual([]);
    expect(await en(B, () => repo.existe('1105'))).toBe(false);
    expect(await en(B, () => repo.buscarPorCodigos(['1105']))).toEqual([]);
    await en(B, () => repo.asegurarPlanBase(plan));
    expect(await en(B, () => repo.listar())).toHaveLength(3);
    expect(await enA(() => repo.listar())).toHaveLength(3);
  });
});
