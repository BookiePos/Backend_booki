import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { ParametrosNominaPgRepository } from './parametros-nomina.pg-repository';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

import { DEFAULT_PAYROLL_SETTINGS } from '../../domain/payroll.constants';

describe('ParametrosNominaPgRepository', () => {
  let base: BasePrueba;
  let repo: ParametrosNominaPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ParametrosNominaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('obtener da null mientras no se crea; crear guarda todo el expediente y lo devuelve igual', async () => {
    await enA(async () => {
      expect(await repo.obtener()).toBeNull();
      const p = await repo.crear({ ...DEFAULT_PAYROLL_SETTINGS });
      expect(p._id).toBe(p.id);
      const { jornadaTramos: _j, recargoDominicalPactado: _r, ...esperado } = DEFAULT_PAYROLL_SETTINGS;
      expect(p).toMatchObject(esperado);
      // Cifras con decimales exactos (790/12 no se redondea) y tablas anidadas enteras.
      expect(p.rentaExentaMaxUvtMes).toBe(790 / 12);
      expect(p.fspTramos).toEqual(DEFAULT_PAYROLL_SETTINGS.fspTramos);
      expect(p.tabla383).toEqual(DEFAULT_PAYROLL_SETTINGS.tabla383);
      expect(p.saludEmpleado).toBe(0.04);
      expect(await repo.obtener()).toEqual(p);
    });
  });

  it('aplica los defaults de Mongoose y descarta lo que el esquema no guarda', async () => {
    await enA(async () => {
      const { exoneracionConfirmada: _a, diasLaborablesSemana: _b, frecuenciaPago: _c, jornadaTramos: _d, ...sin } = DEFAULT_PAYROLL_SETTINGS;
      const p = await repo.crear({ ...sin, empresaExoneradaAportes: false, recargoDominicalPactado: 1.2 } as never);
      expect(p).toMatchObject({ exoneracionConfirmada: false, diasLaborablesSemana: 6, frecuenciaPago: 'mensual', year: 2026 });
      expect('recargoDominicalPactado' in p).toBe(false);
      expect('jornadaTramos' in p).toBe(false);
    });
  });

  it('actualizar cambia cada clave dada, quita las opcionales con undefined e ignora las desconocidas', async () => {
    await enA(async () => {
      const jornada = [{ desde: '2026-01-01', horasSemana: 44 }] as never;
      const p = await repo.crear({ ...DEFAULT_PAYROLL_SETTINGS, jornadaTramos: jornada });
      expect(p.jornadaTramos).toEqual(jornada);
      const r = await repo.actualizar(p.id, {
        smmlv: 2_000_000,
        frecuenciaPago: 'quincenal',
        diasLaborablesSemana: 5,
        jornadaTramos: undefined,
        recargoDominicalPactado: 2,
      });
      expect(r).toMatchObject({ smmlv: 2_000_000, frecuenciaPago: 'quincenal', diasLaborablesSemana: 5, uvt: DEFAULT_PAYROLL_SETTINGS.uvt });
      expect('jornadaTramos' in r!).toBe(false);
      expect('recargoDominicalPactado' in r!).toBe(false);
      expect((await repo.actualizar(p.id, {}))!.smmlv).toBe(2_000_000);
      expect(await repo.actualizar('no-es-id', { smmlv: 1 })).toBeNull();
      expect(await repo.actualizar(nuevoId(), { smmlv: 1 })).toBeNull();
    });
  });

  it('los días laborables fuera de 5 a 6 se rechazan como el min/max de Mongoose', async () => {
    await enA(async () => {
      await expect(repo.crear({ ...DEFAULT_PAYROLL_SETTINGS, diasLaborablesSemana: 7 })).rejects.toBeInstanceOf(Error);
      const p = await repo.crear({ ...DEFAULT_PAYROLL_SETTINGS });
      await expect(repo.actualizar(p.id, { diasLaborablesSemana: 4 })).rejects.toBeInstanceOf(Error);
    });
  });

  it('aislamiento: la empresa B no ve ni modifica los parámetros de A y tiene los suyos', async () => {
    const p = await enA(() => repo.crear({ ...DEFAULT_PAYROLL_SETTINGS }));
    await enB(async () => {
      expect(await repo.obtener()).toBeNull();
      expect(await repo.actualizar(p.id, { smmlv: 1 })).toBeNull();
      const propio = await repo.crear({ ...DEFAULT_PAYROLL_SETTINGS, smmlv: 5 });
      expect((await repo.obtener())!.id).toBe(propio.id);
    });
    expect((await enA(() => repo.obtener()))!.smmlv).toBe(DEFAULT_PAYROLL_SETTINGS.smmlv);
  });
});
