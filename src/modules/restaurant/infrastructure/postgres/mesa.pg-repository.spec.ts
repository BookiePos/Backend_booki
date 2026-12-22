import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import type { NuevaMesa } from '../../domain/restaurante';
import { MesaPgRepository } from './mesa.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';

describe('MesaPgRepository', () => {
  let base: BasePrueba;
  let repo: MesaPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new MesaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nueva = (extra: Partial<NuevaMesa> = {}): NuevaMesa => ({ sedeId: SEDE, name: 'Mesa 1', zone: 'Principal', seats: 4, status: 'free', ...extra });

  it('crear devuelve ids como texto, _id alias, currentOrderId null y activa', async () => {
    const m = await enA(() => repo.crear(nueva()));
    expect(m.id).toMatch(/^[0-9a-f]{24}$/);
    expect(m._id).toBe(m.id);
    expect(m).toMatchObject({ sedeId: SEDE, name: 'Mesa 1', zone: 'Principal', seats: 4, status: 'free', active: true, currentOrderId: null });
    expect('businessId' in m).toBe(false);
  });

  it('listar ordena por zona y nombre y filtra por sedes', async () => {
    await enA(async () => {
      await repo.crear(nueva({ name: 'B2', zone: 'Terraza' }));
      await repo.crear(nueva({ name: 'A1', zone: 'Terraza' }));
      await repo.crear(nueva({ name: 'Z9', zone: 'Principal' }));
      await repo.crear(nueva({ name: 'C3', zone: 'Principal', sedeId: SEDE2 }));
      expect((await repo.listar(null)).map((m) => m.name)).toEqual(['C3', 'Z9', 'A1', 'B2']);
      expect((await repo.listar([SEDE])).map((m) => m.name)).toEqual(['Z9', 'A1', 'B2']);
      expect(await repo.listar([])).toEqual([]);
    });
  });

  it('ocupar fija el estado y la comanda; liberar los deja libre y sin comanda (null); cambiarEstado solo toca el estado', async () => {
    await enA(async () => {
      const m = await repo.crear(nueva());
      const comanda = nuevoId();
      await repo.ocupar(m.id, comanda);
      expect(await repo.buscarPorId(m.id)).toMatchObject({ status: 'occupied', currentOrderId: comanda });
      await repo.cambiarEstado(m.id, 'bill_requested');
      expect(await repo.buscarPorId(m.id)).toMatchObject({ status: 'bill_requested', currentOrderId: comanda });
      await repo.liberar(m.id);
      expect(await repo.buscarPorId(m.id)).toMatchObject({ status: 'free', currentOrderId: null });
    });
  });

  it('actualizar aplica solo lo que viene; null si no existe', async () => {
    await enA(async () => {
      const m = await repo.crear(nueva());
      const r = await repo.actualizar(m.id, { name: 'Mesa 9', seats: 6 });
      expect(r).toMatchObject({ name: 'Mesa 9', seats: 6, zone: 'Principal', active: true });
      expect((await repo.actualizar(m.id, { active: false }))!.active).toBe(false);
      expect((await repo.actualizar(m.id, {}))!.name).toBe('Mesa 9');
      expect(await repo.actualizar(nuevoId(), { name: 'x' })).toBeNull();
    });
  });

  it('buscarPorId con un id inválido o ausente es null; eliminar borra', async () => {
    await enA(async () => {
      expect(await repo.buscarPorId('no-es-un-id')).toBeNull();
      const m = await repo.crear(nueva());
      await repo.eliminar(m.id);
      expect(await repo.buscarPorId(m.id)).toBeNull();
      await expect(repo.eliminar('xx')).resolves.toBeUndefined();
      await expect(repo.ocupar('xx', nuevoId())).resolves.toBeUndefined();
    });
  });

  it('ocupar a la vez desde dos comandas: queda una de las dos, nunca mezcla', async () => {
    const m = await enA(() => repo.crear(nueva()));
    const [c1, c2] = [nuevoId(), nuevoId()];
    await enA(() => Promise.all([repo.ocupar(m.id, c1), repo.ocupar(m.id, c2)]));
    const leida = (await enA(() => repo.buscarPorId(m.id)))!;
    expect(leida.status).toBe('occupied');
    expect([c1, c2]).toContain(leida.currentOrderId);
  });

  it('aislamiento: la empresa B no ve ni modifica mesas de A', async () => {
    const m = await enA(() => repo.crear(nueva()));
    await enB(async () => {
      expect(await repo.buscarPorId(m.id)).toBeNull();
      expect(await repo.listar(null)).toEqual([]);
      expect(await repo.actualizar(m.id, { name: 'x' })).toBeNull();
      await repo.ocupar(m.id, nuevoId());
      await repo.cambiarEstado(m.id, 'bill_requested');
      await repo.liberar(m.id);
      await repo.eliminar(m.id);
    });
    expect(await enA(() => repo.buscarPorId(m.id))).toMatchObject({ name: 'Mesa 1', status: 'free', currentOrderId: null });
  });
});
