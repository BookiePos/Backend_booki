import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';

import { CategoriaProductoPgRepository } from './categoria-producto.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';

describe('CategoriaProductoPgRepository', () => {
  let base: BasePrueba;
  let repo: CategoriaProductoPgRepository;
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new CategoriaProductoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('crear recorta el nombre y entrega id string con alias _id', async () => {
    const c = await enA(() => repo.crear('  Lácteos '));
    expect(c).toMatchObject({ name: 'Lácteos', active: true });
    expect(c.id).toMatch(/^[0-9a-f]{24}$/);
    expect(c._id).toBe(c.id);
  });

  it('listarActivas va por nombre; listarTodas incluye las inactivas', async () => {
    await enA(async () => {
      const b = await repo.crear('Bebidas');
      await repo.crear('Aseo');
      await repo.actualizar(b.id, { active: false });
      expect((await repo.listarActivas()).map((c) => c.name)).toEqual(['Aseo']);
      expect(await repo.listarTodas()).toHaveLength(2);
    });
  });

  it('buscarPorId / buscarPorIds: id inválido es null o se ignora', async () => {
    await enA(async () => {
      const c = await repo.crear('Granos');
      expect(await repo.buscarPorId('no-es-un-id')).toBeNull();
      expect((await repo.buscarPorId(c.id))?.name).toBe('Granos');
      expect(await repo.buscarPorIds(['xx'])).toEqual([]);
      expect((await repo.buscarPorIds([c.id, 'xx'])).map((x) => x.id)).toEqual([c.id]);
    });
  });

  it('buscarPorNombre exacto, salvo excluirId', async () => {
    await enA(async () => {
      const c = await repo.crear('Granos');
      expect((await repo.buscarPorNombre('Granos'))?.id).toBe(c.id);
      expect(await repo.buscarPorNombre('Granos', c.id)).toBeNull();
      expect(await repo.buscarPorNombre('granos')).toBeNull();
    });
  });

  it('actualizar cambia nombre y estado; id inexistente es null', async () => {
    await enA(async () => {
      const c = await repo.crear('Granos');
      const r = await repo.actualizar(c.id, { name: ' Cereales ', active: false });
      expect(r).toMatchObject({ name: 'Cereales', active: false });
      expect(await repo.actualizar('68b0f3c2a1d4e5f6a7b8c9d0', { name: 'X' })).toBeNull();
      expect(await repo.actualizar('xx', { name: 'X' })).toBeNull();
    });
  });

  it('el nombre es único por empresa, pero otra empresa puede repetirlo', async () => {
    await enA(() => repo.crear('Granos'));
    await expect(enA(() => repo.crear('Granos'))).rejects.toThrow();
    await expect(en(B, () => repo.crear('Granos'))).resolves.toMatchObject({ name: 'Granos' });
  });

  it('eliminar borra la categoría', async () => {
    await enA(async () => {
      const c = await repo.crear('Granos');
      await repo.eliminar(c.id);
      expect(await repo.buscarPorId(c.id)).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve ni modifica las categorías de A', async () => {
    const c = await enA(() => repo.crear('Granos'));
    await en(B, async () => {
      expect(await repo.listarTodas()).toEqual([]);
      expect(await repo.buscarPorId(c.id)).toBeNull();
      expect(await repo.actualizar(c.id, { name: 'Hack' })).toBeNull();
      await repo.eliminar(c.id);
    });
    expect((await enA(() => repo.buscarPorId(c.id)))?.name).toBe('Granos');
  });

  it('un nombre en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.crear('')).rejects.toBeInstanceOf(Error);
    });
  });
});
