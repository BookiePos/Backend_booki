import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import type { NuevaTarifaImpuesto } from '../../domain/tax-rate';
import { TarifaImpuestoPgRepository } from './tarifa-impuesto.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';

const t = (o: Partial<NuevaTarifaImpuesto> = {}): NuevaTarifaImpuesto => ({
  code: 'IVA_19',
  name: 'IVA 19%',
  kind: 'iva',
  rate: 19,
  basis: 'porcentaje',
  effectiveFrom: '2026-01-01',
  active: true,
  system: false,
  ...o,
});

describe('TarifaImpuestoPgRepository', () => {
  let base: BasePrueba;
  let repo: TarifaImpuestoPgRepository;
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new TarifaImpuestoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('insertarSemillas: sin orden, e ignora el choque con el índice único (dos siembras a la vez)', async () => {
    await enA(async () => {
      await repo.insertarSemillas([]);
      await repo.insertarSemillas([t({ system: true }), t({ code: 'INC_8', kind: 'inc', rate: 8, system: true })]);
      // La segunda siembra repite una vigencia y agrega otra: no falla y deja la nueva.
      await repo.insertarSemillas([t({ system: true }), t({ code: 'EXENTO', kind: 'exento', rate: 0, system: true })]);
      expect((await repo.listar()).map((x) => x.code)).toEqual(['EXENTO', 'INC_8', 'IVA_19']);
    });
  });

  it('codigosDeSistema pide los códigos distintos de las vigencias de sistema', async () => {
    await enA(async () => {
      await repo.crear(t({ system: true }));
      await repo.crear(t({ system: true, effectiveFrom: '2027-01-01', rate: 20 }));
      await repo.crear(t({ code: 'OTRO', system: false }));
      expect(await repo.codigosDeSistema()).toEqual(['IVA_19']);
    });
  });

  it('listar ordena por código y vigencia descendente, con id string', async () => {
    await enA(async () => {
      await repo.crear(t({ code: 'INC_8', rate: 8, kind: 'inc' }));
      await repo.crear(t({ effectiveFrom: '2026-01-01' }));
      await repo.crear(t({ effectiveFrom: '2027-01-01', rate: 20 }));
      const r = await repo.listar();
      expect(r.map((x) => `${x.code}@${x.effectiveFrom}`)).toEqual([
        'INC_8@2026-01-01',
        'IVA_19@2027-01-01',
        'IVA_19@2026-01-01',
      ]);
      expect(r[0]!.id).toMatch(/^[0-9a-f]{24}$/);
    });
  });

  it('buscarVigente toma la de mayor vigencia <= fecha, o null', async () => {
    await enA(async () => {
      await repo.crear(t({ rate: 19, effectiveFrom: '2026-01-01' }));
      await repo.crear(t({ rate: 20, effectiveFrom: '2027-01-01' }));
      expect((await repo.buscarVigente('IVA_19', '2026-12-31'))!.rate).toBe(19);
      expect((await repo.buscarVigente('IVA_19', '2027-01-01'))!.rate).toBe(20);
      expect(await repo.buscarVigente('IVA_19', '2025-12-31')).toBeNull();
      expect(await repo.buscarVigente('NO', '2030-01-01')).toBeNull();
    });
  });

  it('guarda tarifas fraccionarias y por unidad sin redondear', async () => {
    await enA(async () => {
      await repo.crear(t({ code: 'BOLSA', kind: 'inc', basis: 'por_unidad', rate: 73 }));
      await repo.crear(t({ code: 'RAR', rate: 2.5 }));
      expect(await repo.ultimaVersion('BOLSA')).toMatchObject({ basis: 'por_unidad', rate: 73 });
      expect((await repo.ultimaVersion('RAR'))!.rate).toBe(2.5);
    });
  });

  it('existeCodigo, existeVigencia, ultimaVersion y crear (código en mayúsculas, valores por defecto)', async () => {
    await enA(async () => {
      expect(await repo.existeCodigo('IVA_19')).toBe(false);
      await repo.crear({
        code: ' iva_19 ',
        name: ' IVA ',
        kind: 'iva',
        rate: 19,
        effectiveFrom: '2026-01-01',
        active: true,
        system: false,
        note: ' n ',
      });
      expect(await repo.existeCodigo('IVA_19')).toBe(true);
      expect(await repo.existeVigencia('IVA_19', '2026-01-01')).toBe(true);
      expect(await repo.existeVigencia('IVA_19', '2026-02-01')).toBe(false);
      expect(await repo.ultimaVersion('IVA_19')).toMatchObject({
        code: 'IVA_19',
        name: 'IVA',
        basis: 'porcentaje',
        note: 'n',
        active: true,
      });
      expect(await repo.ultimaVersion('NO')).toBeNull();
      await expect(repo.crear(t())).rejects.toThrow();
    });
  });

  it('actualizarMetadatos cambia todas las vigencias del código y devuelve cuántas halló', async () => {
    await enA(async () => {
      await repo.crear(t());
      await repo.crear(t({ effectiveFrom: '2027-01-01' }));
      expect(await repo.actualizarMetadatos('IVA_19', { name: 'Nuevo', active: false })).toBe(2);
      expect((await repo.listar()).every((x) => x.name === 'Nuevo' && !x.active)).toBe(true);
      expect(await repo.actualizarMetadatos('IVA_19', {})).toBe(2);
      expect(await repo.actualizarMetadatos('NO', { active: true })).toBe(0);
    });
  });

  it('aislamiento: la empresa B no ve ni modifica las tarifas de A', async () => {
    await enA(() => repo.crear(t({ system: true })));
    await en(B, async () => {
      expect(await repo.listar()).toEqual([]);
      expect(await repo.codigosDeSistema()).toEqual([]);
      expect(await repo.existeCodigo('IVA_19')).toBe(false);
      expect(await repo.buscarVigente('IVA_19', '2030-01-01')).toBeNull();
      expect(await repo.actualizarMetadatos('IVA_19', { active: false })).toBe(0);
      await expect(repo.crear(t({ rate: 5 }))).resolves.toBeUndefined();
    });
    expect(await enA(() => repo.ultimaVersion('IVA_19'))).toMatchObject({ rate: 19, active: true });
  });

  it('un código o una vigencia en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      for (const campo of ['code', 'effectiveFrom'] as const) {
        await expect(repo.crear(t({ [campo]: '' }))).rejects.toBeInstanceOf(Error);
      }
    });
  });
});
