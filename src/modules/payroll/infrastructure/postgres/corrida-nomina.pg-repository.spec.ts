import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { CorridaNominaPgRepository } from './corrida-nomina.pg-repository';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

import type { ColillaData, NuevaCorrida, TotalesCorrida } from '../../domain/nomina';

const totales = (costo = 100): TotalesCorrida => ({ devengado: 10, deducciones: 2, neto: 8, aportes: 3, provisiones: 4, costo });
const colilla = (employeeId: string, extra: Record<string, unknown> = {}): ColillaData =>
  ({
    employeeId,
    employeeName: `Emp ${employeeId}`,
    salarioBase: 2_000_000,
    salaryType: 'ordinario',
    diasTrabajados: 30,
    breakdown: { devengado: { sueldo: 2_000_000, extra: [1, 2.5] }, anidado: { ok: true } },
    otrasDeduccionesDetalle: [{ concept: 'Consumo', amount: 5000, source: 'sale' }],
    totalDevengado: 2_000_000,
    totalDeducciones: 160_000,
    netoPagar: 1_840_000,
    costoEmpleador: 2_600_000,
    ...extra,
  }) as unknown as ColillaData;

describe('CorridaNominaPgRepository', () => {
  let base: BasePrueba;
  let repo: CorridaNominaPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new CorridaNominaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const sede = nuevoId();
  const nueva = (extra: Partial<NuevaCorrida> = {}): NuevaCorrida => ({
    period: '2026-09',
    coverage: 'all',
    sedeId: null,
    status: 'borrador',
    slips: [colilla('e1'), colilla('e2', { sedeId: sede, docNumber: '9', alertas: ['tope'] })],
    totals: totales(),
    createdByEmail: 'a@b.co',
    ...extra,
  });

  it('crear guarda las colillas en orden con su detalle entero; la consolidada lleva sedeId null', async () => {
    const c = await enA(() => repo.crear(nueva()));
    expect(c).toMatchObject({ period: '2026-09', coverage: 'all', status: 'borrador', sedeId: null, totals: totales() });
    expect(c._id).toBe(c.id);
    expect(c.slips.map((s) => s.employeeId)).toEqual(['e1', 'e2']);
    expect(c.slips[0]).toMatchObject({
      pagadoQuincena: 0,
      alertas: [],
      breakdown: { devengado: { sueldo: 2_000_000, extra: [1, 2.5] }, anidado: { ok: true } },
      otrasDeduccionesDetalle: [{ concept: 'Consumo', amount: 5000, source: 'sale' }],
    });
    expect('sedeId' in c.slips[0]!).toBe(false);
    expect(c.slips[1]).toMatchObject({ sedeId: sede, docNumber: '9', alertas: ['tope'] });
    expect('pago' in c).toBe(false);
    expect(await enA(() => repo.buscarPorId(c.id))).toEqual(c);
  });

  it('el índice único (período, cobertura, sede) rechaza el duplicado, también el de la consolidada (sede nula)', async () => {
    await enA(async () => {
      await repo.crear(nueva());
      await expect(repo.crear(nueva())).rejects.toBeInstanceOf(Error);
      await repo.crear(nueva({ coverage: 'sede', sedeId: sede }));
      await expect(repo.crear(nueva({ coverage: 'sede', sedeId: sede }))).rejects.toBeInstanceOf(Error);
      await repo.crear(nueva({ period: '2026-10' }));
    });
  });

  it('buscarPorPeriodoCobertura filtra por sede o, con null, la consolidada', async () => {
    await enA(async () => {
      const todas = await repo.crear(nueva());
      const deSede = await repo.crear(nueva({ coverage: 'sede', sedeId: sede }));
      expect((await repo.buscarPorPeriodoCobertura('2026-09', 'all', null))!.id).toBe(todas.id);
      expect((await repo.buscarPorPeriodoCobertura('2026-09', 'sede', sede))!.id).toBe(deSede.id);
      expect(await repo.buscarPorPeriodoCobertura('2026-09', 'sede', nuevoId())).toBeNull();
      expect(await repo.buscarPorPeriodoCobertura('2026-09', 'sede', null)).toBeNull();
    });
  });

  it('reemplazarCalculo cambia colillas y totales; cerrar, fijarPago y reabrir mueven estado, cierre y pago', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      const r = await repo.reemplazarCalculo(c.id, { slips: [colilla('e3')], totals: totales(7) });
      expect(r!.slips.map((s) => s.employeeId)).toEqual(['e3']);
      expect(r!.totals.costo).toBe(7);
      const pago = { medio: '47', fecha: '2026-09-30', declaradoPor: 'x@y.co', declaradoEn: new Date('2026-09-30T10:00:00Z') };
      const p = await repo.fijarPago(c.id, pago);
      expect(p!.pago).toEqual(pago);
      const cerrada = await repo.cerrar(c.id, { closedAt: new Date('2026-10-01T00:00:00Z') });
      expect(cerrada).toMatchObject({ status: 'cerrada', closedAt: new Date('2026-10-01T00:00:00Z'), pago });
      const abierta = await repo.reabrir(c.id);
      expect(abierta!.status).toBe('borrador');
      expect('closedAt' in abierta!).toBe(false);
      expect('pago' in abierta!).toBe(false);
      expect(abierta!.slips).toHaveLength(1);
      const conPago = await repo.cerrar(c.id, { closedAt: new Date(), pago: { medio: '10', fecha: '2026-09-30' } });
      expect(conPago!.pago).toEqual({ medio: '10', fecha: '2026-09-30' });
      expect(await repo.cerrar(nuevoId(), { closedAt: new Date() })).toBeNull();
      expect(await repo.reabrir('no-es-id')).toBeNull();
      expect(await repo.fijarPago(nuevoId(), pago)).toBeNull();
      expect(await repo.reemplazarCalculo(nuevoId(), { slips: [], totals: totales() })).toBeNull();
    });
  });

  it('eliminar borra la corrida y sus colillas; un id inválido no hace nada', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      await repo.eliminar('no-es-id');
      await repo.eliminar(c.id);
      expect(await repo.buscarPorId(c.id)).toBeNull();
      expect(await repo.listarDelPeriodo('2026-09')).toEqual([]);
      const filas = await base.db.execute(`select count(*)::int as n from app.payroll_run_slips`);
      expect((filas.rows[0] as { n: number }).n).toBe(0);
    });
  });

  it('listarBorradores y ultimaCerrada devuelven solo lo que Mongo seleccionaba', async () => {
    await enA(async () => {
      expect(await repo.ultimaCerrada()).toBeNull();
      const a = await repo.crear(nueva({ period: '2026-08' }));
      const b = await repo.crear(nueva({ period: '2026-09' }));
      await repo.cerrar(a.id, { closedAt: new Date() });
      await repo.cerrar(b.id, { closedAt: new Date() });
      const c = await repo.crear(nueva({ period: '2026-10' }));
      expect(await repo.ultimaCerrada()).toEqual({ id: b.id, _id: b.id, period: '2026-09' });
      expect(await repo.listarBorradores(['2026-08', '2026-10'])).toEqual([
        { id: c.id, _id: c.id, period: '2026-10', coverage: 'all', sedeId: null },
      ]);
      expect(await repo.listarBorradores([])).toEqual([]);
    });
  });

  it('listarResumen no trae colillas, limita a las de esas sedes, más reciente primero y hasta 60', async () => {
    await enA(async () => {
      const t = await repo.crear(nueva({ period: '2026-08' }));
      const s = await repo.crear(nueva({ coverage: 'sede', sedeId: sede }));
      const todas = await repo.listarResumen(null);
      expect(todas.map((c) => c.id)).toEqual([s.id, t.id]);
      expect('slips' in todas[0]!).toBe(false);
      expect((await repo.listarResumen([sede])).map((c) => c.id)).toEqual([s.id]);
      expect(await repo.listarResumen([])).toEqual([]);
    });
  });

  it('listarParaResultados trae solo periodo, sede, cobertura, estado, creación y totals.costo', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva({ totals: totales(55) }));
      const [r] = await repo.listarParaResultados();
      expect(r).toEqual({
        id: c.id,
        _id: c.id,
        period: '2026-09',
        sedeId: null,
        coverage: 'all',
        status: 'borrador',
        createdAt: c.createdAt,
        totals: { costo: 55 },
      });
    });
  });

  it('ultimaDeAlcance: con sedes, las de esas sedes y las consolidadas, la de período más reciente', async () => {
    await enA(async () => {
      const otra = nuevoId();
      await repo.crear(nueva({ period: '2026-08' }));
      const deSede = await repo.crear(nueva({ period: '2026-09', coverage: 'sede', sedeId: sede }));
      await repo.crear(nueva({ period: '2026-10', coverage: 'sede', sedeId: otra }));
      expect((await repo.ultimaDeAlcance([sede]))!.id).toBe(deSede.id);
      expect((await repo.ultimaDeAlcance(null))!.period).toBe('2026-10');
      expect((await repo.ultimaDeAlcance([]))!.period).toBe('2026-08');
      expect('slips' in (await repo.ultimaDeAlcance(null))!).toBe(false);
    });
  });

  it('periodoCerradoConEmpleado, hayCerradaConEmpleados y listarDelPeriodoConEmpleados miran las colillas', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva({ period: '2026-08' }));
      await repo.cerrar(a.id, { closedAt: new Date() });
      const b = await repo.crear(nueva({ period: '2026-09', coverage: 'sede', sedeId: sede }));
      expect(await repo.periodoCerradoConEmpleado(['2026-08', '2026-09'], 'e1')).toBe('2026-08');
      expect(await repo.periodoCerradoConEmpleado(['2026-09'], 'e1')).toBeNull();
      expect(await repo.periodoCerradoConEmpleado(['2026-08'], 'nadie')).toBeNull();
      expect(await repo.periodoCerradoConEmpleado([], 'e1')).toBeNull();
      expect(await repo.hayCerradaConEmpleados('2026-08', ['x', 'e2'])).toBe(true);
      expect(await repo.hayCerradaConEmpleados('2026-09', ['e1'])).toBe(false);
      expect(await repo.hayCerradaConEmpleados('2026-08', [])).toBe(false);
      expect(await repo.listarDelPeriodoConEmpleados('2026-09', ['e1'])).toEqual([
        { id: b.id, _id: b.id, coverage: 'sede', sedeId: sede },
      ]);
      expect(await repo.listarDelPeriodoConEmpleados('2026-09', [])).toEqual([]);
    });
  });

  it('listarDelPeriodo trae todas las del período con sus colillas', async () => {
    await enA(async () => {
      await repo.crear(nueva());
      await repo.crear(nueva({ coverage: 'sede', sedeId: sede }));
      await repo.crear(nueva({ period: '2026-10' }));
      const r = await repo.listarDelPeriodo('2026-09');
      expect(r).toHaveLength(2);
      expect(r.every((c) => c.slips.length === 2)).toBe(true);
    });
  });

  it('colillasDeEmpleado devuelve solo las colillas de ese empleado con employeeId, diasTrabajados y breakdown', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva({ period: '2026-08' }));
      await repo.cerrar(a.id, { closedAt: new Date() });
      await repo.crear(nueva({ period: '2026-09' }));
      const r = await repo.colillasDeEmpleado({ employeeId: 'e2', periodos: ['2026-08', '2026-09'], estados: ['cerrada'] });
      expect(r).toEqual([
        {
          period: '2026-08',
          slips: [{ employeeId: 'e2', diasTrabajados: 30, breakdown: { devengado: { sueldo: 2_000_000, extra: [1, 2.5] }, anidado: { ok: true } } }],
        },
      ]);
      expect(await repo.colillasDeEmpleado({ employeeId: 'e2', periodos: [], estados: ['cerrada'] })).toEqual([]);
      expect(await repo.colillasDeEmpleado({ employeeId: 'nadie', periodos: ['2026-08'], estados: ['cerrada'] })).toEqual([]);
    });
  });

  it('aislamiento: la empresa B no ve ni modifica las corridas de A y puede tener la suya del mismo período', async () => {
    const c = await enA(() => repo.crear(nueva()));
    await enB(async () => {
      expect(await repo.buscarPorId(c.id)).toBeNull();
      expect(await repo.buscarPorPeriodoCobertura('2026-09', 'all', null)).toBeNull();
      expect(await repo.listarResumen(null)).toEqual([]);
      expect(await repo.listarDelPeriodo('2026-09')).toEqual([]);
      expect(await repo.hayCerradaConEmpleados('2026-09', ['e1'])).toBe(false);
      expect(await repo.cerrar(c.id, { closedAt: new Date() })).toBeNull();
      expect(await repo.reemplazarCalculo(c.id, { slips: [], totals: totales() })).toBeNull();
      await repo.eliminar(c.id);
      await repo.crear(nueva());
    });
    expect(await enA(() => repo.buscarPorId(c.id))).toMatchObject({ status: 'borrador' });
    expect((await enA(() => repo.buscarPorId(c.id)))!.slips).toHaveLength(2);
  });
});
