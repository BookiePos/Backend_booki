import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { PagoPrestacionPgRepository } from './pago-prestacion.pg-repository';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

import { PagoPrestacionDuplicadoError, type NuevoPagoPrestacion } from '../../domain/nomina';

describe('PagoPrestacionPgRepository', () => {
  let base: BasePrueba;
  let repo: PagoPrestacionPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new PagoPrestacionPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const sede = nuevoId();
  const nuevo = (extra: Partial<NuevoPagoPrestacion> = {}): NuevoPagoPrestacion => ({
    employeeId: 'e1',
    tipo: 'prima',
    monto: 1_000_000,
    retencionFuente: 0,
    periodoDesde: '2026-01-01',
    periodoHasta: '2026-06-30',
    dias: 180,
    pago: { medio: '47', fecha: '2026-06-30' },
    estado: 'registrado',
    ...extra,
  });

  it('crear guarda el pago como subobjeto, la sede como cadena y devuelve id y _id', async () => {
    const p = await enA(() => repo.crear(nuevo({ sedeId: sede, observacion: ' ok ' })));
    expect(p).toMatchObject({ sedeId: sede, monto: 1_000_000, retencionFuente: 0, pago: { medio: '47', fecha: '2026-06-30' }, estado: 'registrado', observacion: 'ok' });
    expect(p._id).toBe(p.id);
    expect('anuladoPor' in p).toBe(false);
    expect(await enA(() => repo.buscarPorId(p.id))).toEqual(p);
    expect(await enA(() => repo.buscarPorId('no-es-id'))).toBeNull();
  });

  it('un segundo pago vivo del mismo trabajador, prestación y tramo se traduce al error de dominio; anulado, ya se puede repetir', async () => {
    await enA(async () => {
      const a = await repo.crear(nuevo());
      await expect(repo.crear(nuevo())).rejects.toBeInstanceOf(PagoPrestacionDuplicadoError);
      await repo.crear(nuevo({ tipo: 'cesantias' }));
      await repo.crear(nuevo({ periodoHasta: '2026-07-31' }));
      await repo.anular(a.id, { anuladoEn: new Date() });
      await repo.crear(nuevo());
    });
  });

  it('dos registros iguales a la vez: solo uno entra', async () => {
    const r = await Promise.allSettled([1, 2, 3].map(() => enA(() => repo.crear(nuevo()))));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(PagoPrestacionDuplicadoError);
  });

  it('buscarVivo y buscarCruzado solo miran los registrados; el cruce usa el rango', async () => {
    await enA(async () => {
      const a = await repo.crear(nuevo());
      expect((await repo.buscarVivo('e1', 'prima', '2026-01-01', '2026-06-30'))!.id).toBe(a.id);
      expect(await repo.buscarVivo('e1', 'prima', '2026-01-01', '2026-06-29')).toBeNull();
      expect(await repo.buscarVivo('e1', 'cesantias', '2026-01-01', '2026-06-30')).toBeNull();
      expect((await repo.buscarCruzado('e1', 'prima', '2026-06-30', '2026-12-31'))!.id).toBe(a.id);
      expect(await repo.buscarCruzado('e1', 'prima', '2026-07-01', '2026-12-31')).toBeNull();
      await repo.anular(a.id, { anuladoEn: new Date() });
      expect(await repo.buscarVivo('e1', 'prima', '2026-01-01', '2026-06-30')).toBeNull();
      expect(await repo.buscarCruzado('e1', 'prima', '2026-06-30', '2026-12-31')).toBeNull();
    });
  });

  it('listar filtra por año de la fecha de pago, anulados y empleados; por fecha de pago, el más reciente primero', async () => {
    await enA(async () => {
      const a = await repo.crear(nuevo({ pago: { medio: '47', fecha: '2026-06-30' } }));
      const b = await repo.crear(nuevo({ tipo: 'cesantias', pago: { medio: '47', fecha: '2026-02-14' } }));
      const c = await repo.crear(nuevo({ employeeId: 'e2', periodoDesde: '2025-07-01', periodoHasta: '2025-12-31', pago: { medio: '10', fecha: '2025-12-20' } }));
      await repo.anular(b.id, { anuladoEn: new Date() });
      expect((await repo.listar({})).map((p) => p.id)).toEqual([a.id, c.id]);
      expect((await repo.listar({ incluirAnulados: true })).map((p) => p.id)).toEqual([a.id, b.id, c.id]);
      expect((await repo.listar({ anio: '2025' })).map((p) => p.id)).toEqual([c.id]);
      expect((await repo.listar({ employeeIds: ['e2'] })).map((p) => p.id)).toEqual([c.id]);
      expect(await repo.listar({ employeeIds: [] })).toEqual([]);
      expect((await repo.listarRegistradosPagadosEntre('2026-06-01', '2026-06-30')).map((p) => p.id)).toEqual([a.id]);
    });
  });

  it('anular es condicional a registrado y solo guarda el motivo si lo hay; de dos a la vez, una sola gana', async () => {
    await enA(async () => {
      const a = await repo.crear(nuevo());
      const fecha = new Date('2026-07-01T00:00:00Z');
      const r = await repo.anular(a.id, { anuladoPor: 'x@y.co', anuladoEn: fecha });
      expect(r).toMatchObject({ estado: 'anulado', anuladoPor: 'x@y.co', anuladoEn: fecha });
      expect('motivoAnulacion' in r!).toBe(false);
      expect(await repo.anular(a.id, { anuladoEn: fecha, motivoAnulacion: 'otra' })).toBeNull();
      expect(await repo.anular('no-es-id', { anuladoEn: fecha })).toBeNull();
      const b = await repo.crear(nuevo({ tipo: 'cesantias' }));
      expect((await repo.anular(b.id, { anuladoEn: fecha, motivoAnulacion: 'error' }))!.motivoAnulacion).toBe('error');
    });
    const c = await enA(() => repo.crear(nuevo({ tipo: 'intereses_cesantias' })));
    const r = await Promise.all([1, 2, 3].map(() => enA(() => repo.anular(c.id, { anuladoEn: new Date() }))));
    expect(r.filter((x) => x !== null)).toHaveLength(1);
  });

  it('aislamiento: la empresa B no ve ni anula los pagos de A, y puede registrar el suyo del mismo tramo', async () => {
    const p = await enA(() => repo.crear(nuevo()));
    await enB(async () => {
      expect(await repo.listar({ incluirAnulados: true })).toEqual([]);
      expect(await repo.buscarPorId(p.id)).toBeNull();
      expect(await repo.buscarVivo('e1', 'prima', '2026-01-01', '2026-06-30')).toBeNull();
      expect(await repo.anular(p.id, { anuladoEn: new Date() })).toBeNull();
      await repo.crear(nuevo());
    });
    expect(await enA(() => repo.buscarPorId(p.id))).toMatchObject({ estado: 'registrado' });
  });
});
