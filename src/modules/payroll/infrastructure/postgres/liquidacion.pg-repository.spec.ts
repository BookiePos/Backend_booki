import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { LiquidacionPgRepository } from './liquidacion.pg-repository';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

import { LiquidacionAprobadaDuplicadaError, type NuevaLiquidacion } from '../../domain/nomina';

describe('LiquidacionPgRepository', () => {
  let base: BasePrueba;
  let repo: LiquidacionPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new LiquidacionPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const sede = nuevoId();
  const pago = { medio: '47', fecha: '2026-10-31' };
  const nueva = (extra: Partial<NuevaLiquidacion> = {}): NuevaLiquidacion => ({
    employeeId: 'e1',
    fechaInicio: '2025-01-01',
    fechaRetiro: '2026-10-20',
    motivo: 'renuncia',
    salarioBase: 2_000_000,
    salaryType: 'ordinario',
    breakdown: { cesantias: 1_000_000, rentaExenta25Indemnizacion: 250_000, detalle: { a: [1, 2] } } as never,
    estado: 'borrador',
    ...extra,
  });

  it('crear guarda la sede como cadena y el desglose entero; sin pago hasta aprobar', async () => {
    const l = await enA(() => repo.crear(nueva({ sedeId: sede, employeeName: 'Ana' })));
    expect(l).toMatchObject({ sedeId: sede, estado: 'borrador', breakdown: { cesantias: 1_000_000, detalle: { a: [1, 2] } } });
    expect(l._id).toBe(l.id);
    expect('pago' in l).toBe(false);
    expect(await enA(() => repo.buscarPorId(l.id))).toEqual(l);
    expect(await enA(() => repo.buscarPorId('no-es-id'))).toBeNull();
  });

  it('aprobar pasa de borrador a aprobada con el pago; ya aprobada devuelve null', async () => {
    await enA(async () => {
      const l = await repo.crear(nueva());
      const r = await repo.aprobar(l.id, pago, 'a@b.co');
      expect(r).toMatchObject({ estado: 'aprobada', pago, aprobadaPor: 'a@b.co' });
      expect(r!.aprobadaEn).toBeInstanceOf(Date);
      expect(await repo.aprobar(l.id, pago, 'a@b.co')).toBeNull();
      expect(await repo.aprobar('no-es-id', pago, undefined)).toBeNull();
      expect(await repo.aprobar(nuevoId(), pago, undefined)).toBeNull();
    });
  });

  it('de dos aprobaciones a la vez de la misma liquidación, una sola gana', async () => {
    const l = await enA(() => repo.crear(nueva()));
    const r = await Promise.all([1, 2, 3].map(() => enA(() => repo.aprobar(l.id, pago, 'a@b.co'))));
    expect(r.filter((x) => x !== null)).toHaveLength(1);
  });

  it('una segunda aprobada del mismo empleado se traduce al error de dominio y deja la liquidación en borrador', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva());
      const b = await repo.crear(nueva());
      await repo.aprobar(a.id, pago, undefined);
      await expect(repo.aprobar(b.id, pago, undefined)).rejects.toBeInstanceOf(LiquidacionAprobadaDuplicadaError);
      expect((await repo.buscarPorId(b.id))!.estado).toBe('borrador');
      // Anulada la primera, la segunda ya puede aprobarse.
      await repo.anular(a.id, undefined);
      expect((await repo.aprobar(b.id, pago, undefined))!.estado).toBe('aprobada');
    });
  });

  it('anular excluye las ya anuladas: de dos a la vez, una sola gana', async () => {
    const l = await enA(() => repo.crear(nueva()));
    const r = await Promise.all([1, 2].map(() => enA(() => repo.anular(l.id, 'x@y.co'))));
    expect(r.filter((x) => x !== null)).toHaveLength(1);
    expect(await enA(() => repo.buscarPorId(l.id))).toMatchObject({ estado: 'anulada', anuladaPor: 'x@y.co' });
    expect(await enA(() => repo.anular('no-es-id', undefined))).toBeNull();
  });

  it('listar trae la más reciente primero y limita a esos empleados', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva());
      const b = await repo.crear(nueva({ employeeId: 'e2' }));
      expect((await repo.listar({})).map((l) => l.id)).toEqual([b.id, a.id]);
      expect((await repo.listar({ employeeIds: ['e1'] })).map((l) => l.id)).toEqual([a.id]);
      expect(await repo.listar({ employeeIds: [] })).toEqual([]);
    });
  });

  it('buscarAprobadaDe devuelve solo la fecha de retiro; buscarAprobadaConRetiroEntre la trae completa', async () => {
    await enA(async () => {
      const l = await repo.crear(nueva());
      expect(await repo.buscarAprobadaDe('e1')).toBeNull();
      await repo.aprobar(l.id, pago, undefined);
      expect(await repo.buscarAprobadaDe('e1')).toEqual({ id: l.id, _id: l.id, fechaRetiro: '2026-10-20' });
      expect((await repo.buscarAprobadaConRetiroEntre('e1', '2026-10-01', '2026-10-31'))!.pago).toEqual(pago);
      expect(await repo.buscarAprobadaConRetiroEntre('e1', '2026-11-01', '2026-11-30')).toBeNull();
    });
  });

  it('listarVigentesDelRetiro trae borrador y aprobadas del rango, solo con empleado y renta exenta', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva());
      const b = await repo.crear(nueva({ employeeId: 'e2', breakdown: { cesantias: 5 } as never }));
      const anulada = await repo.crear(nueva({ employeeId: 'e3' }));
      await repo.anular(anulada.id, undefined);
      await repo.crear(nueva({ employeeId: 'e4', fechaRetiro: '2026-12-01' }));
      expect(await repo.listarVigentesDelRetiro('2026-10-01', '2026-10-31')).toEqual([
        { id: a.id, _id: a.id, employeeId: 'e1', breakdown: { rentaExenta25Indemnizacion: 250_000 } },
        { id: b.id, _id: b.id, employeeId: 'e2' },
      ]);
    });
  });

  it('aislamiento: la empresa B no ve ni aprueba las liquidaciones de A, y puede aprobar la suya del mismo empleado', async () => {
    const l = await enA(() => repo.crear(nueva()));
    await enA(() => repo.aprobar(l.id, pago, undefined));
    await enB(async () => {
      expect(await repo.listar({})).toEqual([]);
      expect(await repo.buscarPorId(l.id)).toBeNull();
      expect(await repo.buscarAprobadaDe('e1')).toBeNull();
      expect(await repo.aprobar(l.id, pago, undefined)).toBeNull();
      expect(await repo.anular(l.id, undefined)).toBeNull();
      const propia = await repo.crear(nueva());
      expect((await repo.aprobar(propia.id, pago, undefined))!.estado).toBe('aprobada');
    });
    expect(await enA(() => repo.buscarPorId(l.id))).toMatchObject({ estado: 'aprobada' });
  });
});
