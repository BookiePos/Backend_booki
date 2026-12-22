import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { NovedadNominaPgRepository } from './novedad-nomina.pg-repository';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);


describe('NovedadNominaPgRepository', () => {
  let base: BasePrueba;
  let repo: NovedadNominaPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new NovedadNominaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const sede = nuevoId();
  const nueva = (extra: Record<string, unknown> = {}) => ({
    employeeId: 'e1',
    tipo: 'vacaciones' as const,
    fechaInicio: '2026-09-10',
    fechaFin: '2026-09-20',
    estado: 'activa' as const,
    ...extra,
  });

  it('crear guarda la sede como cadena, el estado activa y devuelve id y _id', async () => {
    const n = await enA(() => repo.crear(nueva({ sedeId: sede, diasHabiles: 8, salarioPromedio: 1_234_567.5, observacion: '  ok ' })));
    expect(n).toMatchObject({ sedeId: sede, estado: 'activa', diasHabiles: 8, salarioPromedio: 1_234_567.5, observacion: 'ok' });
    expect(n._id).toBe(n.id);
    expect('anuladaPor' in n).toBe(false);
    expect(await enA(() => repo.buscarPorId(n.id))).toEqual(n);
    expect(await enA(() => repo.buscarPorId('no-es-id'))).toBeNull();
  });

  it('listar: la de inicio más reciente primero, con filtros de empleados y fechas', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva({ fechaInicio: '2026-01-05', fechaFin: '2026-01-10' }));
      const b = await repo.crear(nueva({ employeeId: 'e2', fechaInicio: '2026-09-05', fechaFin: '2026-09-10' }));
      const c = await repo.crear(nueva({ fechaInicio: '2026-05-01', fechaFin: '2026-05-04' }));
      expect((await repo.listar({})).map((n) => n.id)).toEqual([b.id, c.id, a.id]);
      expect((await repo.listar({ employeeIds: ['e1'] })).map((n) => n.id)).toEqual([c.id, a.id]);
      expect(await repo.listar({ employeeIds: [] })).toEqual([]);
      expect((await repo.listar({ fechaInicioHasta: '2026-05-31', fechaFinDesde: '2026-05-01' })).map((n) => n.id)).toEqual([c.id]);
    });
  });

  it('las consultas de cruce solo miran las activas del empleado que tocan el rango', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva());
      const anulada = await repo.crear(nueva({ fechaInicio: '2026-09-12', fechaFin: '2026-09-14' }));
      await repo.anular(anulada.id, 'x@y.co');
      await repo.crear(nueva({ employeeId: 'e2' }));
      await repo.crear(nueva({ tipo: 'incapacidad_comun', fechaInicio: '2026-10-01', fechaFin: '2026-10-03' }));
      expect((await repo.listarActivasQueTocan(['e1'], '2026-09-15', '2026-09-30')).map((n) => n.id)).toEqual([a.id]);
      expect(await repo.listarActivasQueTocan([], '2026-09-15', '2026-09-30')).toEqual([]);
      expect((await repo.buscarCruce('e1', '2026-09-20', '2026-09-25'))!.id).toBe(a.id);
      expect(await repo.buscarCruce('e1', '2026-09-21', '2026-09-25')).toBeNull();
      expect(await repo.listarCruzadasSalvo(a.id, 'e1', '2026-09-01', '2026-09-30')).toEqual([]);
      expect(await repo.listarCruzadasSalvo(nuevoId(), 'e1', '2026-09-01', '2026-09-30')).toHaveLength(1);
      expect((await repo.listarVacaciones('e1', '2026-09-01', '2026-09-30')).map((n) => n.id)).toEqual([a.id]);
      expect(await repo.listarVacaciones('e1', '2026-10-01', '2026-10-31')).toEqual([]);
    });
  });

  it('anular es condicional a que siga activa: de dos a la vez, una sola gana', async () => {
    const n = await enA(() => repo.crear(nueva()));
    const r = await Promise.all([1, 2, 3].map(() => enA(() => repo.anular(n.id, 'x@y.co'))));
    expect(r.filter((x) => x !== null)).toHaveLength(1);
    expect(await enA(() => repo.buscarPorId(n.id))).toMatchObject({ estado: 'anulada', anuladaPor: 'x@y.co' });
    expect((await enA(() => repo.buscarPorId(n.id)))!.anuladaEn).toBeInstanceOf(Date);
    expect(await enA(() => repo.anular('no-es-id', undefined))).toBeNull();
  });

  it('eliminar borra la novedad', async () => {
    await enA(async () => {
      const n = await repo.crear(nueva());
      await repo.eliminar('no-es-id');
      await repo.eliminar(n.id);
      expect(await repo.buscarPorId(n.id)).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve, anula ni borra las novedades de A', async () => {
    const n = await enA(() => repo.crear(nueva()));
    await enB(async () => {
      expect(await repo.listar({})).toEqual([]);
      expect(await repo.buscarPorId(n.id)).toBeNull();
      expect(await repo.buscarCruce('e1', '2026-09-01', '2026-09-30')).toBeNull();
      expect(await repo.listarActivasQueTocan(['e1'], '2026-09-01', '2026-09-30')).toEqual([]);
      expect(await repo.anular(n.id, undefined)).toBeNull();
      await repo.eliminar(n.id);
    });
    expect(await enA(() => repo.buscarPorId(n.id))).toMatchObject({ estado: 'activa' });
  });
});
