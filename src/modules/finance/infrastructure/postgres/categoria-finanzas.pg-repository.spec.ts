import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';

import { CategoriaFinanzasPgRepository } from './categoria-finanzas.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('CategoriaFinanzasPgRepository', () => {
  let base: BasePrueba;
  let repo: CategoriaFinanzasPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new CategoriaFinanzasPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nueva = (name: string, kind: 'income' | 'expense' = 'expense', system = false) => ({
    name,
    kind,
    system,
    active: true,
  });

  it('sembrar inserta todas de una vez y contarDelSistema cuenta solo las system', async () => {
    await enA(async () => {
      expect(await repo.contarDelSistema()).toBe(0);
      await repo.sembrar([nueva('Ventas', 'income', true), nueva('Arriendo', 'expense', true), nueva('Otra')]);
      expect(await repo.contarDelSistema()).toBe(2);
      expect(await repo.listar()).toHaveLength(3);
      await repo.sembrar([]);
    });
  });

  it('listar va por naturaleza y nombre', async () => {
    await enA(async () => {
      await repo.sembrar([nueva('Zeta', 'income'), nueva('Beta'), nueva('Alfa'), nueva('Ventas', 'income')]);
      expect((await repo.listar()).map((c) => c.name)).toEqual(['Alfa', 'Beta', 'Ventas', 'Zeta']);
    });
  });

  it('crear entrega id string con alias _id y sin campos vacíos; autoSource queda null', async () => {
    const c = await enA(() => repo.crear({ ...nueva('  Servicios  '), autoSource: null }));
    expect(c.id).toMatch(/^[0-9a-f]{24}$/);
    expect(c._id).toBe(c.id);
    expect(c.name).toBe('Servicios');
    expect(c.autoSource).toBeNull();
    expect('accountCode' in c).toBe(false);
  });

  it('buscarPorId: id inválido o inexistente es null', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva('X'));
      expect(await repo.buscarPorId('no-es-id')).toBeNull();
      expect(await repo.buscarPorId(nuevoId())).toBeNull();
      expect((await repo.buscarPorId(c.id))?.name).toBe('X');
    });
  });

  it('actualizar aplica los cambios; sin cambios devuelve la misma; inexistente es null', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva('X'));
      const u = await repo.actualizar(c.id, { name: 'Y', active: false, accountCode: '5105' });
      expect(u).toMatchObject({ name: 'Y', active: false, accountCode: '5105' });
      expect((await repo.actualizar(c.id, {}))?.name).toBe('Y');
      expect(await repo.actualizar(nuevoId(), { name: 'Z' })).toBeNull();
      expect(await repo.actualizar('xx', { name: 'Z' })).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve ni modifica las de A', async () => {
    const c = await enA(() => repo.crear(nueva('De A', 'expense', true)));
    await enB(async () => {
      expect(await repo.listar()).toEqual([]);
      expect(await repo.contarDelSistema()).toBe(0);
      expect(await repo.buscarPorId(c.id)).toBeNull();
      expect(await repo.actualizar(c.id, { name: 'Hackeada' })).toBeNull();
    });
    expect((await enA(() => repo.buscarPorId(c.id)))?.name).toBe('De A');
  });

  it('un nombre en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.crear(nueva(''))).rejects.toBeInstanceOf(Error);
    });
  });
});
