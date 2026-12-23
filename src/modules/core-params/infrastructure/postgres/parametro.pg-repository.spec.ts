import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import type { NuevaVersionParametro } from '../../domain/parameter';
import { ParametroPgRepository } from './parametro.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = '68b0f3c2a1d4e5f6a7b8c9d0';

const v = (o: Partial<NuevaVersionParametro> = {}): NuevaVersionParametro => ({
  key: 'caja.tolerancia',
  label: 'Tolerancia',
  group: 'caja',
  valueType: 'money',
  value: 500,
  effectiveFrom: '2026-01-01',
  system: false,
  ...o,
});

describe('ParametroPgRepository', () => {
  let base: BasePrueba;
  let repo: ParametroPgRepository;
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ParametroPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('descartarIndiceLegado no falla (en Postgres no hay índice viejo)', async () => {
    await expect(repo.descartarIndiceLegado()).resolves.toBeUndefined();
  });

  it('insertarSemillas y clavesDeSistema: solo las claves sembradas por el sistema', async () => {
    await enA(async () => {
      await repo.insertarSemillas([]);
      await repo.insertarSemillas([v({ system: true }), v({ key: 'b', system: true }), v({ key: 'c' })]);
      expect((await repo.clavesDeSistema()).sort()).toEqual(['b', 'caja.tolerancia']);
    });
  });

  it('guarda y devuelve el valor con su tipo (número, texto numérico, booleano)', async () => {
    await enA(async () => {
      await repo.crear(v({ key: 'n', value: 19 }));
      await repo.crear(v({ key: 't', valueType: 'text', value: '123' }));
      await repo.crear(v({ key: 'b', valueType: 'boolean', value: false }));
      expect((await repo.ultimaVersion('n'))!.value).toBe(19);
      expect((await repo.ultimaVersion('t'))!.value).toBe('123');
      expect((await repo.ultimaVersion('b'))!.value).toBe(false);
    });
  });

  it('listarGlobales: solo el ámbito global, por clave y vigencia descendente', async () => {
    await enA(async () => {
      await repo.crear(v({ key: 'b', effectiveFrom: '2026-01-01' }));
      await repo.crear(v({ key: 'a', effectiveFrom: '2026-01-01' }));
      await repo.crear(v({ key: 'a', effectiveFrom: '2026-06-01', value: 700 }));
      await repo.crear(v({ key: 'a', effectiveFrom: '2026-03-01', sedeId: SEDE }));
      const r = await repo.listarGlobales();
      expect(r.map((x) => `${x.key}@${x.effectiveFrom}`)).toEqual(['a@2026-06-01', 'a@2026-01-01', 'b@2026-01-01']);
      expect(r.every((x) => x.sedeId === null)).toBe(true);
    });
  });

  it('buscarVigente: la de mayor vigencia <= fecha, global o de la sede', async () => {
    await enA(async () => {
      await repo.crear(v({ value: 1, effectiveFrom: '2026-01-01' }));
      await repo.crear(v({ value: 2, effectiveFrom: '2026-06-01' }));
      await repo.crear(v({ value: 9, effectiveFrom: '2026-03-01', sedeId: SEDE }));
      expect((await repo.buscarVigente('caja.tolerancia', '2026-05-31', null))!.value).toBe(1);
      expect((await repo.buscarVigente('caja.tolerancia', '2026-06-01', null))!.value).toBe(2);
      expect((await repo.buscarVigente('caja.tolerancia', '2026-12-31', SEDE))!.value).toBe(9);
      expect(await repo.buscarVigente('caja.tolerancia', '2025-12-31', null)).toBeNull();
      expect(await repo.buscarVigente('otra', '2026-12-31', null)).toBeNull();
    });
  });

  it('existeClave, existeVigencia, ultimaVersion y crear', async () => {
    await enA(async () => {
      expect(await repo.existeClave('caja.tolerancia')).toBe(false);
      await repo.crear(v({ effectiveFrom: '2026-01-01', note: ' nota ', createdByEmail: 'a@b.c' }));
      await repo.crear(v({ effectiveFrom: '2026-06-01' }));
      expect(await repo.existeClave('caja.tolerancia')).toBe(true);
      expect(await repo.existeVigencia('caja.tolerancia', '2026-06-01')).toBe(true);
      expect(await repo.existeVigencia('caja.tolerancia', '2026-07-01')).toBe(false);
      expect((await repo.ultimaVersion('caja.tolerancia'))!.effectiveFrom).toBe('2026-06-01');
      expect(await repo.ultimaVersion('x')).toBeNull();
      const primera = (await repo.buscarVigente('caja.tolerancia', '2026-02-01', null))!;
      expect(primera).toMatchObject({ note: 'nota', createdByEmail: 'a@b.c', sedeId: null, system: false });
      expect(primera.id).toMatch(/^[0-9a-f]{24}$/);
    });
  });

  it('una sola versión por clave, alcance y fecha (también en el ámbito global)', async () => {
    await enA(async () => {
      await repo.crear(v());
      await expect(repo.crear(v())).rejects.toThrow();
    });
    await enA(async () => {
      await repo.crear(v({ sedeId: SEDE }));
      await expect(repo.crear(v({ sedeId: SEDE }))).rejects.toThrow();
    });
  });

  it('aislamiento: la empresa B no ve ni choca con los parámetros de A', async () => {
    await enA(() => repo.crear(v({ system: true })));
    await en(B, async () => {
      expect(await repo.listarGlobales()).toEqual([]);
      expect(await repo.existeClave('caja.tolerancia')).toBe(false);
      expect(await repo.clavesDeSistema()).toEqual([]);
      expect(await repo.ultimaVersion('caja.tolerancia')).toBeNull();
      expect(await repo.buscarVigente('caja.tolerancia', '2030-01-01', null)).toBeNull();
      // La misma clave y fecha en B no choca con A.
      await expect(repo.crear(v({ value: 3 }))).resolves.toBeUndefined();
    });
    expect((await enA(() => repo.ultimaVersion('caja.tolerancia')))!.value).toBe(500);
  });

  it('una clave, una etiqueta o una vigencia en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      for (const campo of ['key', 'label', 'effectiveFrom'] as const) {
        await expect(repo.crear(v({ [campo]: '' }))).rejects.toBeInstanceOf(Error);
      }
    });
  });
});
