import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { RegistroDuplicadoError } from '../../domain/finanzas';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { MovimientoTesoreriaPgRepository } from './movimiento-tesoreria.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';

describe('MovimientoTesoreriaPgRepository', () => {
  let base: BasePrueba;
  let repo: MovimientoTesoreriaPgRepository;
  const CUENTA = '444444444444444444444444';

  beforeAll(async () => {
    base = await basePrueba();
    repo = new MovimientoTesoreriaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nuevo = (extra: Partial<Parameters<MovimientoTesoreriaPgRepository['crear']>[0]> = {}) => ({
    accountId: CUENTA,
    date: '2026-10-01',
    direction: 'in' as const,
    amount: 100,
    concept: 'x',
    createdByEmail: 's',
    ...extra,
  });

  it('el duplicado del índice único parcial sale como RegistroDuplicadoError (auto-posteo idempotente)', async () => {
    await enA(async () => {
      const m = nuevo({ auto: true, sourceType: 'sale', sourceId: 'v1' });
      await repo.crear(m);
      await expect(repo.crear(m)).rejects.toBeInstanceOf(RegistroDuplicadoError);
      // Otro origen, otro tipo de origen, o un movimiento manual con el mismo id: no chocan.
      await repo.crear({ ...m, sourceId: 'v2' });
      await repo.crear({ ...m, sourceType: 'expense' });
      await repo.crear({ ...m, auto: false });
      await repo.crear({ ...m, auto: false });
      expect(await repo.listarDeCuenta(CUENTA, {})).toHaveLength(5);
    });
  });

  it('el mismo origen automático en otra empresa no choca', async () => {
    const m = nuevo({ auto: true, sourceType: 'sale', sourceId: 'v1' });
    await enA(() => repo.crear(m));
    await enB(() => repo.crear(m));
  });

  it('cualquier otro error de escritura se propaga tal cual (monto negativo viola el check)', async () => {
    await enA(async () => {
      const err = await repo.crear(nuevo({ amount: -5 })).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(RegistroDuplicadoError);
    });
  });

  it('crear entrega referencias como texto, defaults, sede null y alias _id', async () => {
    const cat = nuevoId();
    await enA(async () => {
      const m = await repo.crear(nuevo({ sedeId: null, categoryId: cat, direction: 'out', amount: 5 }));
      expect(m.id).toMatch(/^[0-9a-f]{24}$/);
      expect(m._id).toBe(m.id);
      expect(m).toMatchObject({ accountId: CUENTA, sedeId: null, categoryId: cat, reconciled: false, sourceType: 'manual', sourceId: null, auto: false });
      const conSede = await repo.crear(nuevo({ sedeId: SEDE }));
      expect(conSede.sedeId).toBe(SEDE);
      expect('categoryId' in conSede).toBe(false);
    });
  });

  it('listarDeCuenta: rango inclusivo, solo esa cuenta, el más reciente primero', async () => {
    await enA(async () => {
      await repo.crear(nuevo({ date: '2026-09-30' }));
      const a = await repo.crear(nuevo({ date: '2026-10-01' }));
      const b = await repo.crear(nuevo({ date: '2026-10-31' }));
      await repo.crear(nuevo({ date: '2026-10-15', accountId: nuevoId() }));
      const r = await repo.listarDeCuenta(CUENTA, { desde: '2026-10-01', hasta: '2026-10-31' });
      expect(r.map((m) => m.id)).toEqual([b.id, a.id]);
      expect(await repo.listarDeCuenta(CUENTA, { desde: '2026-10-02' })).toHaveLength(1);
      expect(await repo.listarDeCuenta(CUENTA, { hasta: '2026-09-30' })).toHaveLength(1);
    });
  });

  it('un empate de fecha y creación se desempata igual siempre: el último creado primero', async () => {
    await enA(async () => {
      const ids: string[] = [];
      for (let i = 0; i < 6; i++) ids.push((await repo.crear(nuevo({ concept: `m${i}` }))).id);
      await base.pg.exec(`update app.finance_movements set created_at = '2026-10-01T00:00:00Z'`);
      expect((await repo.listarDeCuenta(CUENTA, {})).map((m) => m.id)).toEqual([...ids].reverse());
    });
  });

  it('fijarConciliados deja conciliados los ids y sin conciliar el resto (solo de esa cuenta)', async () => {
    await enA(async () => {
      const a = await repo.crear(nuevo());
      const b = await repo.crear(nuevo({ reconciled: true }));
      const c = await repo.crear(nuevo());
      const ajena = await repo.crear(nuevo({ accountId: nuevoId(), reconciled: true }));
      await repo.fijarConciliados(CUENTA, [a.id, c.id]);
      const estado = async (cuenta: string) =>
        Object.fromEntries((await repo.listarDeCuenta(cuenta, {})).map((m) => [m.id, m.reconciled]));
      expect(await estado(CUENTA)).toEqual({ [a.id]: true, [b.id]: false, [c.id]: true });
      expect(await estado(ajena.accountId)).toEqual({ [ajena.id]: true });
      await repo.fijarConciliados(CUENTA, []);
      expect(Object.values(await estado(CUENTA))).toEqual([false, false, false]);
    });
  });

  it('al anular una venta quita también los movimientos por canal (<id>:<canal>), y solo los automáticos', async () => {
    await enA(async () => {
      const auto = (sourceId: string, sourceType: 'sale' | 'expense' = 'sale') =>
        repo.crear(nuevo({ auto: true, sourceType, sourceId }));
      await auto('abc');
      await auto('abc:card');
      await auto('abc:nequi');
      await auto('abcd:nequi');
      await auto('abc', 'expense');
      await repo.crear(nuevo({ auto: false, sourceType: 'sale', sourceId: 'abc' }));
      await repo.eliminarAutomaticos('sale', ['abc'], { conDerivados: true });
      const quedan = (await repo.listarDeCuenta(CUENTA, {})).map((m) => `${m.sourceType}:${m.sourceId}:${m.auto}`).sort();
      expect(quedan).toEqual(['expense:abc:true', 'sale:abc:false', 'sale:abcd:nequi:true']);
    });
  });

  it('sin derivados solo quita los orígenes exactos, y sin ids no toca nada', async () => {
    await enA(async () => {
      await repo.crear(nuevo({ auto: true, sourceType: 'expense', sourceId: 'e1' }));
      await repo.crear(nuevo({ auto: true, sourceType: 'expense', sourceId: 'e1:x' }));
      await repo.eliminarAutomaticos('expense', [], { conDerivados: false });
      expect(await repo.listarDeCuenta(CUENTA, {})).toHaveLength(2);
      await repo.eliminarAutomaticos('expense', ['e1'], { conDerivados: false });
      expect((await repo.listarDeCuenta(CUENTA, {})).map((m) => m.sourceId)).toEqual(['e1:x']);
    });
  });

  it('el resumen de la cuenta solo trae sentido, monto y conciliación (el saldo cuadra)', async () => {
    await enA(async () => {
      await repo.crear(nuevo({ direction: 'in', amount: 700 }));
      await repo.crear(nuevo({ direction: 'out', amount: 200, reconciled: true }));
      const resumen = await repo.resumenDeCuenta(CUENTA);
      expect(resumen).toEqual([
        { direction: 'in', amount: 700, reconciled: false },
        { direction: 'out', amount: 200, reconciled: true },
      ]);
      const saldo = resumen.reduce((s, m) => s + (m.direction === 'in' ? m.amount : -m.amount), 0);
      expect(saldo).toBe(500);
    });
  });

  it('aislamiento: la empresa B no ve ni toca los movimientos de A', async () => {
    const m = await enA(() => repo.crear(nuevo({ auto: true, sourceType: 'sale', sourceId: 'v1' })));
    await enB(async () => {
      expect(await repo.listarDeCuenta(CUENTA, {})).toEqual([]);
      expect(await repo.resumenDeCuenta(CUENTA)).toEqual([]);
      await repo.fijarConciliados(CUENTA, [m.id]);
      await repo.eliminarAutomaticos('sale', ['v1'], { conDerivados: true });
    });
    const [intacto] = await enA(() => repo.listarDeCuenta(CUENTA, {}));
    expect(intacto).toMatchObject({ id: m.id, reconciled: false });
  });

  it('una fecha, un concepto o un autor en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      for (const campo of ['date', 'concept', 'createdByEmail'] as const) {
        const err = await repo.crear(nuevo({ [campo]: '' })).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(RegistroDuplicadoError);
      }
    });
  });
});
