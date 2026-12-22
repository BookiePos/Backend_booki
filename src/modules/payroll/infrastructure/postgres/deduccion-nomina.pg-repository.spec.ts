import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { DeduccionNominaPgRepository } from './deduccion-nomina.pg-repository';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);


describe('DeduccionNominaPgRepository', () => {
  let base: BasePrueba;
  let repo: DeduccionNominaPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new DeduccionNominaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const sede = nuevoId();
  const nueva = (extra: Record<string, unknown> = {}) => ({
    employeeId: 'e1',
    employeeName: 'Ana',
    concept: 'Consumo',
    amount: 5000,
    date: '2026-09-10',
    status: 'pending' as const,
    source: 'manual' as const,
    ...extra,
  });
  const arrastre = (corridaId: string, extra: Record<string, unknown> = {}) => ({
    corridaId,
    employeeId: 'e1',
    employeeName: 'Ana',
    concept: 'Saldo a cargo',
    amount: 7000,
    date: '2026-10-01',
    note: 'neto negativo',
    ...extra,
  });

  it('crear guarda la sede como cadena y devuelve id y _id, sin campos vacíos', async () => {
    const d = await enA(() => repo.crear(nueva({ sedeId: sede, sourceId: 'v1' })));
    expect(d).toMatchObject({ sedeId: sede, sourceId: 'v1', status: 'pending', amount: 5000 });
    expect(d._id).toBe(d.id);
    expect('appliedRunId' in d).toBe(false);
    expect(await enA(() => repo.buscarPorId(d.id))).toEqual(d);
  });

  it('un monto negativo o un concepto en blanco se rechazan como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.crear(nueva({ amount: -1 }))).rejects.toBeInstanceOf(Error);
      await expect(repo.crear(nueva({ concept: '' }))).rejects.toBeInstanceOf(Error);
    });
  });

  it('listar trae la más reciente primero y limita por sedes, empleado y estado', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva({ sedeId: sede }));
      const b = await repo.crear(nueva({ employeeId: 'e2', status: 'approved' }));
      const c = await repo.crear(nueva({ sedeId: sede }));
      expect((await repo.listar({})).map((d) => d.id)).toEqual([c.id, b.id, a.id]);
      expect((await repo.listar({ sedeIds: [sede] })).map((d) => d.id)).toEqual([c.id, a.id]);
      expect((await repo.listar({ sedeIds: null, employeeId: 'e2' })).map((d) => d.id)).toEqual([b.id]);
      expect((await repo.listar({ status: 'approved' })).map((d) => d.id)).toEqual([b.id]);
      expect(await repo.listar({ sedeIds: [] })).toEqual([]);
    });
  });

  it('actualizar cambia estado, aprobador y nota; un id inválido o inexistente da null', async () => {
    await enA(async () => {
      const d = await repo.crear(nueva({ note: 'x' }));
      const r = await repo.actualizar(d.id, { status: 'approved', approvedByEmail: 'a@b.co', note: undefined });
      expect(r).toMatchObject({ status: 'approved', approvedByEmail: 'a@b.co', note: 'x' });
      expect(await repo.actualizar('no-es-id', { status: 'approved' })).toBeNull();
      expect(await repo.actualizar(nuevoId(), { status: 'approved' })).toBeNull();
      expect(await repo.buscarPorId('no-es-id')).toBeNull();
    });
  });

  it('aplicarACorrida marca solo las aprobadas y cuenta cuántas cambió; listarAplicadasDe y soltarDeCorrida van por la corrida', async () => {
    await enA(async () => {
      const corrida = nuevoId();
      const a = await repo.crear(nueva({ status: 'approved' }));
      const b = await repo.crear(nueva({ status: 'approved', amount: 3000 }));
      const c = await repo.crear(nueva({ status: 'pending' }));
      expect(await repo.listarAprobadasDe(['e1'])).toHaveLength(2);
      expect(await repo.listarAprobadasDe([])).toEqual([]);
      expect(await repo.aplicarACorrida([a.id, b.id, c.id], corrida, '2026-09')).toBe(2);
      expect(await repo.aplicarACorrida([], corrida, '2026-09')).toBe(0);
      expect(await repo.buscarPorId(a.id)).toMatchObject({ status: 'applied', appliedRunId: corrida, appliedPeriod: '2026-09' });
      expect(await repo.buscarPorId(c.id)).toMatchObject({ status: 'pending' });
      const aplicadas = await repo.listarAplicadasDe(corrida);
      expect(aplicadas.map((d) => Object.keys(d).sort())).toEqual([
        ['_id', 'amount', 'id', 'source'],
        ['_id', 'amount', 'id', 'source'],
      ]);
      expect((await repo.listarDeEmpleadoEnCorridas('e1', [corrida])).map((d) => d.id)).toEqual([a.id, b.id]);
      expect(await repo.listarDeEmpleadoEnCorridas('e1', [])).toEqual([]);
      await repo.soltarDeCorrida(corrida);
      const suelta = await repo.buscarPorId(a.id);
      expect(suelta).toMatchObject({ status: 'approved' });
      expect('appliedRunId' in suelta!).toBe(false);
      expect('appliedPeriod' in suelta!).toBe(false);
    });
  });

  it('dos corridas a la vez no se llevan la misma deducción: solo una la aplica', async () => {
    const d = await enA(() => repo.crear(nueva({ status: 'approved' })));
    const intento = (corrida: string) => enA(() => repo.aplicarACorrida([d.id], corrida, '2026-09'));
    const r = await Promise.all([intento(nuevoId()), intento(nuevoId()), intento(nuevoId())]);
    expect(r.sort()).toEqual([0, 0, 1]);
  });

  it('cancelarDeVenta y restaurarDeVenta mueven solo las pendientes/aprobadas y las canceladas de esa venta', async () => {
    await enA(async () => {
      const p = await repo.crear(nueva({ source: 'sale', sourceId: 'v1' }));
      const ap = await repo.crear(nueva({ source: 'sale', sourceId: 'v1', status: 'approved' }));
      const ya = await repo.crear(nueva({ source: 'sale', sourceId: 'v1', status: 'applied' }));
      const otra = await repo.crear(nueva({ source: 'sale', sourceId: 'v2' }));
      expect((await repo.buscarAplicadaDeVenta('v1'))!.id).toBe(ya.id);
      expect(await repo.buscarAplicadaDeVenta('v2')).toBeNull();
      await repo.cancelarDeVenta('v1');
      expect((await repo.buscarPorId(p.id))!.status).toBe('cancelled');
      expect((await repo.buscarPorId(ap.id))!.status).toBe('cancelled');
      expect((await repo.buscarPorId(ya.id))!.status).toBe('applied');
      expect((await repo.buscarPorId(otra.id))!.status).toBe('pending');
      await repo.restaurarDeVenta('v1');
      expect((await repo.buscarPorId(p.id))!.status).toBe('pending');
      expect((await repo.buscarPorId(ap.id))!.status).toBe('pending');
    });
  });

  describe('arrastres', () => {
    it('crearArrastreSiNoExiste crea el vigente aprobado y dice false si ya había uno', async () => {
      await enA(async () => {
        const corrida = nuevoId();
        expect(await repo.crearArrastreSiNoExiste(arrastre(corrida, { sedeId: sede }))).toBe(true);
        expect(await repo.crearArrastreSiNoExiste(arrastre(corrida))).toBe(false);
        expect(await repo.crearArrastreSiNoExiste(arrastre(corrida, { employeeId: 'e2' }))).toBe(true);
        const [d] = await repo.listarAprobadasDe(['e1']);
        expect(d).toMatchObject({ source: 'arrastre', sourceId: corrida, status: 'approved', sedeId: sede, amount: 7000 });
      });
    });

    it('un cierre simultáneo deja un solo arrastre por (corrida, empleado)', async () => {
      const corrida = nuevoId();
      const r = await Promise.all([1, 2, 3, 4].map(() => enA(() => repo.crearArrastreSiNoExiste(arrastre(corrida)))));
      expect(r.filter(Boolean)).toHaveLength(1);
      expect(await enA(() => repo.listarAprobadasDe(['e1']))).toHaveLength(1);
    });

    it('anularArrastres cancela, renombra sourceId y deja crear el vigente de nuevo; el aplicado se encuentra', async () => {
      await enA(async () => {
        const corrida = nuevoId();
        await repo.crearArrastreSiNoExiste(arrastre(corrida));
        await repo.anularArrastres(corrida);
        expect(await repo.listarAprobadasDe(['e1'])).toEqual([]);
        const [anulado] = await repo.listar({ status: 'cancelled' });
        expect(anulado).toMatchObject({ status: 'cancelled', sourceIdAnulado: corrida });
        expect('sourceId' in anulado!).toBe(false);
        expect(await repo.crearArrastreSiNoExiste(arrastre(corrida))).toBe(true);
        const [vigente] = await repo.listarAprobadasDe(['e1']);
        await repo.aplicarACorrida([vigente!.id], nuevoId(), '2026-10');
        expect((await repo.buscarArrastreAplicado(corrida))!.id).toBe(vigente!.id);
        // El aplicado no se anula.
        await repo.anularArrastres(corrida);
        expect((await repo.buscarPorId(vigente!.id))!.status).toBe('applied');
        expect(await repo.buscarArrastreAplicado(nuevoId())).toBeNull();
      });
    });
  });

  it('aislamiento: la empresa B no ve ni toca las deducciones de A, y sus arrastres no chocan', async () => {
    const corrida = nuevoId();
    const d = await enA(() => repo.crear(nueva({ status: 'approved' })));
    await enA(() => repo.crearArrastreSiNoExiste(arrastre(corrida)));
    await enB(async () => {
      expect(await repo.listar({})).toEqual([]);
      expect(await repo.buscarPorId(d.id)).toBeNull();
      expect(await repo.listarAprobadasDe(['e1'])).toEqual([]);
      expect(await repo.aplicarACorrida([d.id], nuevoId(), '2026-09')).toBe(0);
      expect(await repo.actualizar(d.id, { status: 'cancelled' })).toBeNull();
      await repo.soltarDeCorrida(corrida);
      expect(await repo.crearArrastreSiNoExiste(arrastre(corrida))).toBe(true);
    });
    expect(await enA(() => repo.buscarPorId(d.id))).toMatchObject({ status: 'approved' });
  });
});
