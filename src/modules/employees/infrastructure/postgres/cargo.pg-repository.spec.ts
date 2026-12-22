import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { CargoDuplicadoError } from '../../domain/empleado';
import { CargoPgRepository } from './cargo.pg-repository';


const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('CargoPgRepository', () => {
  let base: BasePrueba;
  let repo: CargoPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new CargoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('crear traduce el duplicado y aplica active=true; actualizar quita la descripción con null', async () => {
    await enA(async () => {
      const c = await repo.crear({ name: 'Cajero', description: 'd' });
      expect(c).toMatchObject({ name: 'Cajero', description: 'd', active: true });
      expect(c._id).toBe(c.id);
      await expect(repo.crear({ name: 'Cajero' })).rejects.toBeInstanceOf(CargoDuplicadoError);
      const otro = await repo.crear({ name: 'Mesero' });
      await expect(repo.actualizar(otro.id, { name: 'Cajero' })).rejects.toBeInstanceOf(CargoDuplicadoError);
      const r = await repo.actualizar(c.id, { description: null, active: false });
      expect('description' in r!).toBe(false);
      expect(r!.active).toBe(false);
    });
  });

  it('listar va por nombre y sin inactivos salvo que se pidan; id inválido da null; eliminar borra', async () => {
    await enA(async () => {
      await repo.crear({ name: 'Zeta' });
      const b = await repo.crear({ name: 'Beta', active: false });
      await repo.crear({ name: 'Alfa' });
      expect((await repo.listar(false)).map((c) => c.name)).toEqual(['Alfa', 'Zeta']);
      expect((await repo.listar(true)).map((c) => c.name)).toEqual(['Alfa', 'Beta', 'Zeta']);
      expect(await repo.buscarPorId('no-es-id')).toBeNull();
      expect(await repo.actualizar('no-es-id', { active: true })).toBeNull();
      await repo.eliminar(b.id);
      expect(await repo.buscarPorId(b.id)).toBeNull();
    });
  });

  it('un nombre en blanco se rechaza', async () => {
    await enA(async () => {
      await expect(repo.crear({ name: '' })).rejects.toBeInstanceOf(Error);
    });
  });

  it('aislamiento: la empresa B no ve ni toca los cargos de A, y puede repetir el nombre', async () => {
    const c = await enA(() => repo.crear({ name: 'Cajero' }));
    await enB(async () => {
      expect(await repo.listar(true)).toEqual([]);
      expect(await repo.buscarPorId(c.id)).toBeNull();
      expect(await repo.actualizar(c.id, { active: false })).toBeNull();
      await repo.eliminar(c.id);
      await repo.crear({ name: 'Cajero' });
    });
    expect(await enA(() => repo.buscarPorId(c.id))).toMatchObject({ active: true });
  });
});
