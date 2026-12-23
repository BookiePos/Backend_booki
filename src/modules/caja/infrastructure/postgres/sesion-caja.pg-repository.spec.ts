import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { CajaYaAbiertaError, type CierreSesionCaja, type NuevaSesionCaja } from '../../domain/caja';
import { SesionCajaPgRepository } from './sesion-caja.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE1 = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';

const nueva = (o: Partial<NuevaSesionCaja> = {}): NuevaSesionCaja => ({
  sedeId: SEDE1,
  openingAmount: 100000,
  openedById: 'u1',
  openedByEmail: 'cajero@x.co',
  openedAt: new Date('2026-09-10T13:00:00Z'),
  ...o,
});
const cierre = (o: Partial<CierreSesionCaja> = {}): CierreSesionCaja => ({
  closedAt: new Date('2026-09-10T23:00:00Z'),
  closedById: 'u1',
  closedByEmail: 'cajero@x.co',
  closedByName: 'Camila',
  countedAmount: 150000,
  expectedCash: 150500,
  difference: -500,
  toleranceApplied: 1000,
  withinTolerance: true,
  salesCount: 3,
  salesTotal: 90000,
  cashSalesTotal: 50500,
  movementsIn: 0,
  movementsOut: 0,
  ...o,
});

describe('SesionCajaPgRepository', () => {
  let base: BasePrueba;
  let repo: SesionCajaPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new SesionCajaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('abrir devuelve el turno plano, open, con ids string y sin campos de cierre', async () => {
    const s = await enA(() => repo.abrir(nueva({ openingBills: 90000, openingCoins: 10000, note: 'n' })));
    expect(s).toMatchObject({ sedeId: SEDE1, status: 'open', openingAmount: 100000, openingBills: 90000, openedByEmail: 'cajero@x.co', note: 'n' });
    expect(s.id).toMatch(/^[0-9a-f]{24}$/);
    expect(s._id).toBe(s.id);
    expect(s.closedAt).toBeUndefined();
    expect(s.offlineNotes).toBeUndefined();
    expect(s.openedAt).toEqual(new Date('2026-09-10T13:00:00Z'));
    expect((await enA(() => repo.buscarAbierta(SEDE1)))!.id).toBe(s.id);
    expect(await enA(() => repo.buscarAbierta(SEDE2))).toBeNull();
  });

  it('una sola caja abierta por sede: la segunda apertura lanza CajaYaAbiertaError (también en carrera)', async () => {
    await enA(() => repo.abrir(nueva()));
    await expect(enA(() => repo.abrir(nueva()))).rejects.toBeInstanceOf(CajaYaAbiertaError);
    await enA(() => repo.abrir(nueva({ sedeId: SEDE2 })));
    const base2 = await Promise.allSettled([enA(() => repo.abrir(nueva({ sedeId: 'ccccccccccccccccccccccc3' }))), enA(() => repo.abrir(nueva({ sedeId: 'ccccccccccccccccccccccc3' })))]);
    expect(base2.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('cerrar libera la sede: se puede abrir otro turno', async () => {
    const s = await enA(() => repo.abrir(nueva()));
    await enA(() => repo.cerrar(s.id, cierre()));
    await enA(() => repo.abrir(nueva()));
  });

  it('cerrar congela el cierre y lo marca closed; lo no informado no se escribe', async () => {
    const s = await enA(() => repo.abrir(nueva()));
    const c = await enA(() => repo.cerrar(s.id, cierre({ countedBills: 100000, countedCoins: undefined, closeNote: undefined })));
    expect(c).toMatchObject({ status: 'closed', countedAmount: 150000, difference: -500, withinTolerance: true, countedBills: 100000, closedByName: 'Camila' });
    expect(c.countedCoins).toBeUndefined();
    expect(c.closeNote).toBeUndefined();
    expect(c.closedAt).toEqual(new Date('2026-09-10T23:00:00Z'));
    await expect(enA(() => repo.cerrar('dddddddddddddddddddddddd', cierre()))).rejects.toThrow(/No existe el turno de caja/);
  });

  it('buscarPorId entrega el turno plano (abierto o cerrado); con id inválido o ajeno, null', async () => {
    const s = await enA(() => repo.abrir(nueva()));
    await enA(() => repo.cerrar(s.id, cierre()));
    expect(await enA(() => repo.buscarPorId(s.id))).toMatchObject({ id: s.id, _id: s.id, status: 'closed' });
    expect(await enA(() => repo.buscarPorId('x'))).toBeNull();
    expect(await enA(() => repo.buscarPorId('dddddddddddddddddddddddd'))).toBeNull();
  });

  it('agregarNotaOffline agrega la nota al turno (en orden), aunque esté cerrado', async () => {
    const s = await enA(() => repo.abrir(nueva()));
    await enA(() => repo.cerrar(s.id, cierre()));
    await enA(() => repo.agregarNotaOffline(s.id, 'FVC-000003 sin conexión'));
    await enA(() => repo.agregarNotaOffline(s.id, 'FVC-000004'));
    expect((await enA(() => repo.buscarPorId(s.id)))!.offlineNotes).toEqual(['FVC-000003 sin conexión', 'FVC-000004']);
  });

  it('listarDelDia: abiertos en [desde, hasta) más los abiertos ahora si se pide; el más reciente primero', async () => {
    const dia = { desde: new Date('2026-09-10T05:00:00Z'), hasta: new Date('2026-09-11T05:00:00Z') };
    const ayer = await enA(() => repo.abrir(nueva({ sedeId: SEDE1, openedAt: new Date('2026-09-09T13:00:00Z') })));
    await enA(() => repo.cerrar(ayer.id, cierre()));
    const antiguaAbierta = await enA(() => repo.abrir(nueva({ sedeId: SEDE2, openedAt: new Date('2026-09-08T13:00:00Z') })));
    const hoy1 = await enA(() => repo.abrir(nueva({ sedeId: SEDE1, openedAt: new Date('2026-09-10T08:00:00Z') })));
    await enA(() => repo.cerrar(hoy1.id, cierre()));
    const hoy2 = await enA(() => repo.abrir(nueva({ sedeId: SEDE1, openedAt: new Date('2026-09-10T15:00:00Z') })));
    const ids = async (inc: boolean, sedes = [SEDE1, SEDE2]) => (await enA(() => repo.listarDelDia(sedes, dia, inc))).map((x) => x.id);
    expect(await ids(false)).toEqual([hoy2.id, hoy1.id]);
    expect(await ids(true)).toEqual([hoy2.id, hoy1.id, antiguaAbierta.id]);
    expect(await ids(true, [SEDE1])).toEqual([hoy2.id, hoy1.id]);
    expect(await enA(() => repo.listarDelDia([], dia, true))).toEqual([]);
  });

  it('listarAbiertas: de esas sedes (o todas con null), el más antiguo primero', async () => {
    const s2 = await enA(() => repo.abrir(nueva({ sedeId: SEDE2, openedAt: new Date('2026-09-10T09:00:00Z') })));
    const s1 = await enA(() => repo.abrir(nueva({ sedeId: SEDE1, openedAt: new Date('2026-09-10T08:00:00Z') })));
    expect((await enA(() => repo.listarAbiertas(null))).map((x) => x.id)).toEqual([s1.id, s2.id]);
    expect((await enA(() => repo.listarAbiertas([SEDE2]))).map((x) => x.id)).toEqual([s2.id]);
    expect(await enA(() => repo.listarAbiertas([]))).toEqual([]);
  });

  it('listarCerradas: cerradas entre desde y hasta (inclusive), el último cierre primero', async () => {
    const mk = async (sede: string, cerrada: string) => {
      const s = await enA(() => repo.abrir(nueva({ sedeId: sede })));
      return enA(() => repo.cerrar(s.id, cierre({ closedAt: new Date(cerrada) })));
    };
    const x1 = await mk(SEDE1, '2026-09-10T20:00:00Z');
    const x2 = await mk(SEDE2, '2026-09-11T02:00:00Z');
    await mk(SEDE1, '2026-09-20T02:00:00Z');
    await enA(() => repo.abrir(nueva({ sedeId: 'eeeeeeeeeeeeeeeeeeeeeeee' })));
    const rango = { desde: new Date('2026-09-10T00:00:00Z'), hasta: new Date('2026-09-11T02:00:00Z') };
    expect((await enA(() => repo.listarCerradas(rango, null))).map((x) => x.id)).toEqual([x2.id, x1.id]);
    expect((await enA(() => repo.listarCerradas(rango, [SEDE1]))).map((x) => x.id)).toEqual([x1.id]);
    expect(await enA(() => repo.listarCerradas(rango, []))).toEqual([]);
  });

  it('historial: página de la sede, el más reciente primero, con el total', async () => {
    for (const h of [8, 9, 10]) {
      const s = await enA(() => repo.abrir(nueva({ openedAt: new Date(`2026-09-${String(h).padStart(2, '0')}T13:00:00Z`) })));
      if (h < 10) await enA(() => repo.cerrar(s.id, cierre()));
    }
    await enA(() => repo.abrir(nueva({ sedeId: SEDE2 })));
    const p1 = await enA(() => repo.historial(SEDE1, 1, 2));
    expect(p1.total).toBe(3);
    expect(p1.rows.map((r) => r.openedAt!.getUTCDate())).toEqual([10, 9]);
    const p2 = await enA(() => repo.historial(SEDE1, 2, 2));
    expect(p2.rows.map((r) => r.openedAt!.getUTCDate())).toEqual([8]);
  });

  it('aislamiento: la empresa B no ve ni modifica los turnos de A, y abre su propia caja en la misma sede', async () => {
    const s = await enA(() => repo.abrir(nueva()));
    expect(await en(B, () => repo.buscarAbierta(SEDE1))).toBeNull();
    expect(await en(B, () => repo.buscarPorId(s.id))).toBeNull();
    expect(await en(B, () => repo.listarAbiertas(null))).toEqual([]);
    expect((await en(B, () => repo.historial(SEDE1, 1, 10))).total).toBe(0);
    await en(B, () => repo.agregarNotaOffline(s.id, 'intruso'));
    await expect(en(B, () => repo.cerrar(s.id, cierre()))).rejects.toThrow(/No existe el turno/);
    const propia = await en(B, () => repo.abrir(nueva()));
    expect(propia.id).not.toBe(s.id);
    const ajeno = await enA(() => repo.buscarPorId(s.id));
    expect(ajeno).toMatchObject({ status: 'open' });
    expect(ajeno!.offlineNotes).toBeUndefined();
  });

  it('quien abre el turno en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.abrir(nueva({ openedById: '' }))).rejects.toBeInstanceOf(Error);
      await expect(repo.abrir(nueva({ openedByEmail: '' }))).rejects.toBeInstanceOf(Error);
    });
  });
});
