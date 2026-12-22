import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import type { NuevoDescuento } from '../../domain/discount';
import { DescuentoPgRepository } from './descuento.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = 'cccccccccccccccccccccccc';
const SEDE2 = 'dddddddddddddddddddddddd';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('DescuentoPgRepository', () => {
  let base: BasePrueba;
  let repo: DescuentoPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new DescuentoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nuevo = (name: string, extra: Partial<NuevoDescuento> = {}): NuevoDescuento => ({
    sedeId: SEDE,
    name,
    type: 'percent',
    value: 5,
    active: true,
    ...extra,
  });

  it('crear guarda la sede como cadena y devuelve ids como cadena con alias _id', async () => {
    const d = await enA(() => repo.crear(nuevo('  Empleados ', { value: 12.5 })));
    expect(d).toMatchObject({ sedeId: SEDE, name: 'Empleados', type: 'percent', value: 12.5, active: true });
    expect(d.id).toMatch(/^[0-9a-f]{24}$/);
    expect(d._id).toBe(d.id);
    expect(d).not.toHaveProperty('businessId');
    expect(d).not.toHaveProperty('seq');
  });

  it('listarDeSede filtra por sede y ordena activos primero, luego nombre', async () => {
    await enA(async () => {
      await repo.crear(nuevo('Zeta'));
      await repo.crear(nuevo('Beta', { active: false }));
      await repo.crear(nuevo('Alfa'));
      await repo.crear(nuevo('Aparte', { sedeId: SEDE2 }));
      expect((await repo.listarDeSede(SEDE)).map((d) => d.name)).toEqual(['Alfa', 'Zeta', 'Beta']);
      expect((await repo.listarDeSede(SEDE2)).map((d) => d.name)).toEqual(['Aparte']);
    });
  });

  it('listarDeSede con el mismo estado y nombre desempata por orden de creación', async () => {
    await enA(async () => {
      const a = await repo.crear(nuevo('Igual'));
      const b = await repo.crear(nuevo('Igual'));
      expect((await repo.listarDeSede(SEDE)).map((d) => d.id)).toEqual([a.id, b.id]);
    });
  });

  it('activosDeSede filtra por ids, sede y active', async () => {
    await enA(async () => {
      const a = await repo.crear(nuevo('A'));
      const inactivo = await repo.crear(nuevo('I', { active: false }));
      const deOtraSede = await repo.crear(nuevo('O', { sedeId: SEDE2 }));
      const r = await repo.activosDeSede(SEDE, [a.id, inactivo.id, deOtraSede.id, nuevoId(), 'no-es-id']);
      expect(r.map((d) => d.id)).toEqual([a.id]);
      expect(await repo.activosDeSede(SEDE, [])).toEqual([]);
    });
  });

  it('actualizar solo toca los campos enviados', async () => {
    await enA(async () => {
      const d = await repo.crear(nuevo('A', { value: 10 }));
      const r = await repo.actualizar(d.id, { value: 15 });
      expect(r).toMatchObject({ name: 'A', value: 15, type: 'percent', active: true, sedeId: SEDE });
      const r2 = await repo.actualizar(d.id, { name: 'B', type: 'amount', active: false, value: undefined });
      expect(r2).toMatchObject({ name: 'B', type: 'amount', active: false, value: 15 });
      expect(await repo.actualizar(d.id, {})).toEqual(r2);
      expect(await repo.actualizar(nuevoId(), { value: 1 })).toBeNull();
    });
  });

  it('eliminar borra solo ese descuento', async () => {
    await enA(async () => {
      const a = await repo.crear(nuevo('A'));
      const b = await repo.crear(nuevo('B'));
      await repo.eliminar(a.id);
      expect(await repo.buscarPorId(a.id)).toBeNull();
      expect(await repo.buscarPorId(b.id)).not.toBeNull();
      await repo.eliminar(nuevoId());
    });
  });

  it('un id inválido no consulta', async () => {
    await enA(async () => {
      expect(await repo.buscarPorId('x')).toBeNull();
      expect(await repo.actualizar('x', { value: 1 })).toBeNull();
      await repo.eliminar('x');
    });
  });

  it('aislamiento: la empresa B no ve, modifica ni borra los descuentos de A', async () => {
    const d = await enA(() => repo.crear(nuevo('De A')));
    expect(await enB(() => repo.listarDeSede(SEDE))).toEqual([]);
    expect(await enB(() => repo.activosDeSede(SEDE, [d.id]))).toEqual([]);
    expect(await enB(() => repo.buscarPorId(d.id))).toBeNull();
    expect(await enB(() => repo.actualizar(d.id, { name: 'Robado' }))).toBeNull();
    await enB(() => repo.eliminar(d.id));
    expect((await enA(() => repo.buscarPorId(d.id)))!.name).toBe('De A');
  });
});
