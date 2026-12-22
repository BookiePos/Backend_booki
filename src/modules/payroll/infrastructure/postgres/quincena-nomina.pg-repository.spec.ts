import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { QuincenaNominaPgRepository } from './quincena-nomina.pg-repository';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

import { QuincenaDuplicadaError, type LineaQuincenaData, type NuevaQuincena } from '../../domain/nomina';

describe('QuincenaNominaPgRepository', () => {
  let base: BasePrueba;
  let repo: QuincenaNominaPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new QuincenaNominaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const sede = nuevoId();
  const linea = (employeeId: string, extra: Partial<LineaQuincenaData> = {}): LineaQuincenaData => ({
    employeeId,
    employeeName: `Emp ${employeeId}`,
    dias: 15,
    sueldo: 1_000_000,
    auxilioTransporte: 100_000,
    recargos: 0,
    horasExtra: 0,
    salud: 40_000,
    pension: 40_000,
    fsp: 0,
    neto: 1_020_000,
    ...extra,
  });
  const nueva = (extra: Partial<NuevaQuincena> = {}): NuevaQuincena => ({
    period: '2026-09',
    coverage: 'all',
    sedeId: null,
    estado: 'pagada',
    pago: { medio: '10', fecha: '2026-09-15' },
    lineas: [linea('e1'), linea('e2', { sedeId: sede })],
    total: 2_040_000,
    registradaPor: 'a@b.co',
    ...extra,
  });

  it('crear guarda las líneas en orden y la sede como cadena; toda la empresa lleva sedeId null', async () => {
    const q = await enA(() => repo.crear(nueva()));
    expect(q).toMatchObject({ period: '2026-09', coverage: 'all', sedeId: null, estado: 'pagada', pago: { medio: '10', fecha: '2026-09-15' }, total: 2_040_000 });
    expect(q._id).toBe(q.id);
    expect(q.lineas.map((l) => l.employeeId)).toEqual(['e1', 'e2']);
    expect(q.lineas[0]).toEqual(linea('e1'));
    expect(q.lineas[1]).toMatchObject({ sedeId: sede });
    expect('anuladaPor' in q).toBe(false);
    expect(await enA(() => repo.buscarPorId(q.id))).toEqual(q);
    expect(await enA(() => repo.buscarPorId('no-es-id'))).toBeNull();
  });

  it('el doble clic (un trabajador ya pagado en el mes) da el error de dominio y no deja nada a medias', async () => {
    await enA(async () => {
      await repo.crear(nueva());
      await expect(repo.crear(nueva({ lineas: [linea('e3'), linea('e1')] }))).rejects.toBeInstanceOf(QuincenaDuplicadaError);
      expect(await repo.listar({})).toHaveLength(1);
      // Otro mes sí; y otro trabajador del mismo mes también.
      await repo.crear(nueva({ period: '2026-10' }));
      await repo.crear(nueva({ lineas: [linea('e9')] }));
    });
  });

  it('dos pagos a la vez de los mismos trabajadores: solo uno entra', async () => {
    const r = await Promise.allSettled([1, 2, 3].map(() => enA(() => repo.crear(nueva()))));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(QuincenaDuplicadaError);
    expect(await enA(() => repo.listar({}))).toHaveLength(1);
  });

  it('anular y restaurar mueven el estado y sus huellas; anulada libera al trabajador y restaurar choca si ya se volvió a pagar', async () => {
    await enA(async () => {
      const q = await repo.crear(nueva());
      const fecha = new Date('2026-09-20T00:00:00Z');
      const an = await repo.anular(q.id, { anuladaPor: 'x@y.co', anuladaEn: fecha, motivoAnulacion: 'error' });
      expect(an).toMatchObject({ estado: 'anulada', anuladaPor: 'x@y.co', anuladaEn: fecha, motivoAnulacion: 'error' });
      expect(an!.lineas).toHaveLength(2);
      // Libre para registrar de nuevo.
      const otra = await repo.crear(nueva());
      await expect(repo.restaurar(q.id)).rejects.toBeInstanceOf(Error);
      await repo.eliminar(otra.id);
      const rest = await repo.restaurar(q.id);
      expect(rest).toMatchObject({ estado: 'pagada' });
      for (const k of ['anuladaPor', 'anuladaEn', 'motivoAnulacion']) expect(k in rest!).toBe(false);
      expect(await repo.anular(nuevoId(), { anuladaEn: fecha })).toBeNull();
      expect(await repo.restaurar('no-es-id')).toBeNull();
    });
  });

  it('listarPagadasConEmpleados solo trae las pagadas del período con alguno de esos empleados, con employeeId y neto', async () => {
    await enA(async () => {
      const q = await repo.crear(nueva());
      const anulada = await repo.crear(nueva({ lineas: [linea('e7')] }));
      await repo.anular(anulada.id, { anuladaEn: new Date() });
      await repo.crear(nueva({ period: '2026-10' }));
      expect(await repo.listarPagadasConEmpleados('2026-09', ['e2', 'e7'])).toEqual([
        { id: q.id, _id: q.id, lineas: [{ employeeId: 'e1', neto: 1_020_000 }, { employeeId: 'e2', neto: 1_020_000 }] },
      ]);
      expect(await repo.listarPagadasConEmpleados('2026-09', [])).toEqual([]);
    });
  });

  it('listarPagadasDeEmpleado trae las completas; listarPagadasDelPeriodo, solo cobertura, sede y nombres', async () => {
    await enA(async () => {
      const q = await repo.crear(nueva());
      const sola = await repo.crear(nueva({ coverage: 'sede', sedeId: sede, lineas: [linea('e5')] }));
      expect(await repo.listarPagadasDeEmpleado('2026-09', 'e1')).toEqual([q]);
      expect(await repo.listarPagadasDeEmpleado('2026-09', 'nadie')).toEqual([]);
      expect(await repo.listarPagadasDelPeriodo('2026-09')).toEqual([
        { id: q.id, _id: q.id, coverage: 'all', sedeId: null, lineas: [{ employeeId: 'e1', employeeName: 'Emp e1' }, { employeeId: 'e2', employeeName: 'Emp e2' }] },
        { id: sola.id, _id: sola.id, coverage: 'sede', sedeId: sede, lineas: [{ employeeId: 'e5', employeeName: 'Emp e5' }] },
      ]);
    });
  });

  it('listar trae la más reciente primero y limita a las de cobertura por sede de esas sedes', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva());
      const b = await repo.crear(nueva({ period: '2026-10', coverage: 'sede', sedeId: sede, lineas: [linea('e5')] }));
      expect((await repo.listar({})).map((q) => q.id)).toEqual([b.id, a.id]);
      expect((await repo.listar({ period: '2026-09' })).map((q) => q.id)).toEqual([a.id]);
      expect((await repo.listar({ sedeIds: [sede] })).map((q) => q.id)).toEqual([b.id]);
      expect(await repo.listar({ sedeIds: [] })).toEqual([]);
      expect(await repo.listar({ sedeIds: null })).toHaveLength(2);
    });
  });

  it('eliminar borra la quincena y sus líneas', async () => {
    await enA(async () => {
      const q = await repo.crear(nueva());
      await repo.eliminar('no-es-id');
      await repo.eliminar(q.id);
      expect(await repo.buscarPorId(q.id)).toBeNull();
      const filas = await base.db.execute(`select count(*)::int as n from app.payroll_quincena_lineas`);
      expect((filas.rows[0] as { n: number }).n).toBe(0);
      await repo.crear(nueva());
    });
  });

  it('aislamiento: la empresa B no ve, anula ni borra las quincenas de A, y puede pagar a los mismos trabajadores', async () => {
    const q = await enA(() => repo.crear(nueva()));
    await enB(async () => {
      expect(await repo.listar({})).toEqual([]);
      expect(await repo.buscarPorId(q.id)).toBeNull();
      expect(await repo.listarPagadasConEmpleados('2026-09', ['e1'])).toEqual([]);
      expect(await repo.listarPagadasDelPeriodo('2026-09')).toEqual([]);
      expect(await repo.anular(q.id, { anuladaEn: new Date() })).toBeNull();
      await repo.eliminar(q.id);
      await repo.crear(nueva());
    });
    expect(await enA(() => repo.buscarPorId(q.id))).toMatchObject({ estado: 'pagada' });
  });
});
