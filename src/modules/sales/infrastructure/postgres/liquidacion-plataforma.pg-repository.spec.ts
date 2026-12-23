import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { LiquidacionPlataformaPgRepository } from './liquidacion-plataforma.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = 'cccccccccccccccccccccccc';
const V1 = 'dddddddddddddddddddddddd';
const liq = (o: Record<string, unknown> = {}) =>
  ({
    platform: 'rappi',
    sedeId: SEDE,
    saleIds: [V1],
    gross: 100000,
    received: 80000,
    commission: 15000,
    commissionIva: 2850,
    retefuente: 100,
    reteIca: 50,
    reteIva: 25,
    ajustePrecio: -10,
    ivaDescontable: false,
    date: '2026-10-05',
    ...o,
  }) as never;

describe('LiquidacionPlataformaPgRepository', () => {
  let base: BasePrueba;
  let repo: LiquidacionPlataformaPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new LiquidacionPlataformaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('crear devuelve la forma de Mongo y buscarPorId la lee', async () => {
    const l = await en(A, () => repo.crear(liq()));
    expect(l).toMatchObject({ platform: 'rappi', sedeId: SEDE, saleIds: [V1], status: 'active', gross: 100000, ajustePrecio: -10 });
    expect(l._id).toBe(l.id);
    for (const k of ['voidedAt', 'voidedByEmail', 'note', 'businessId']) expect(l).not.toHaveProperty(k);
    expect((await en(A, () => repo.buscarPorId(l.id)))?.id).toBe(l.id);
    expect(await en(A, () => repo.buscarPorId('no-es-id'))).toBeNull();
  });

  it('listar filtra por sede y plataforma, la fecha más reciente primero', async () => {
    const a = await en(A, () => repo.crear(liq({ date: '2026-10-01' })));
    const b = await en(A, () => repo.crear(liq({ date: '2026-10-09' })));
    await en(A, () => repo.crear(liq({ platform: 'didi' })));
    expect((await en(A, () => repo.listar({ sedeId: SEDE, platform: 'rappi' }))).map((x) => x.id)).toEqual([b.id, a.id]);
    expect(await en(A, () => repo.listar({ sedeId: SEDE }))).toHaveLength(3);
  });

  it('tomarParaAnular es condicional; marcarAnulada y eliminar', async () => {
    const l = await en(A, () => repo.crear(liq()));
    const en1 = new Date('2026-10-10T00:00:00Z');
    const t = await en(A, () => repo.tomarParaAnular(l.id, 'x@y.co', en1));
    expect(t).toMatchObject({ status: 'voiding', voidedByEmail: 'x@y.co', voidedAt: en1 });
    expect(await en(A, () => repo.tomarParaAnular(l.id, 'z@y.co', en1))).not.toBeNull(); // voiding sigue tomable
    expect((await en(A, () => repo.marcarAnulada(l.id)))?.status).toBe('void');
    expect(await en(A, () => repo.tomarParaAnular(l.id, 'x@y.co', en1))).toBeNull();
    await en(A, () => repo.marcarAnulando(l.id));
    expect((await en(A, () => repo.buscarPorId(l.id)))?.status).toBe('voiding');
    await en(A, () => repo.eliminar(l.id));
    expect(await en(A, () => repo.buscarPorId(l.id))).toBeNull();
  });

  it('totalesPorPlataforma suma solo las activas, en el rango, por plataforma', async () => {
    await en(A, () => repo.crear(liq({ date: '2026-10-01' })));
    await en(A, () => repo.crear(liq({ date: '2026-10-20' })));
    await en(A, () => repo.crear(liq({ date: '2026-11-20' })));
    const anulada = await en(A, () => repo.crear(liq({ date: '2026-10-02' })));
    await en(A, () => repo.marcarAnulada(anulada.id));
    await en(A, () => repo.crear(liq({ platform: 'didi', date: '2026-10-03' })));
    const t = await en(A, () => repo.totalesPorPlataforma(SEDE, { desde: '2026-10-01', hasta: '2026-10-31' }));
    expect(t).toEqual([
      { platform: 'didi', settlements: 1, received: 80000, commission: 15000, commissionIva: 2850, retenciones: 175, ajustePrecio: -10 },
      { platform: 'rappi', settlements: 2, received: 160000, commission: 30000, commissionIva: 5700, retenciones: 350, ajustePrecio: -20 },
    ]);
  });

  it('aislamiento: B no ve ni anula las liquidaciones de A', async () => {
    const l = await en(A, () => repo.crear(liq()));
    expect(await en(B, () => repo.buscarPorId(l.id))).toBeNull();
    expect(await en(B, () => repo.listar({ sedeId: SEDE }))).toEqual([]);
    expect(await en(B, () => repo.tomarParaAnular(l.id, 'x', new Date()))).toBeNull();
    expect(await en(B, () => repo.marcarAnulada(l.id))).toBeNull();
    await en(B, () => repo.eliminar(l.id));
    expect(await en(B, () => repo.totalesPorPlataforma(SEDE, {}))).toEqual([]);
    expect((await en(A, () => repo.buscarPorId(l.id)))?.status).toBe('active');
  });

  it('una fecha en blanco se rechaza como en Mongoose', async () => {
    await expect(en(A, () => repo.crear(liq({ date: '' })))).rejects.toBeInstanceOf(Error);
  });
});
