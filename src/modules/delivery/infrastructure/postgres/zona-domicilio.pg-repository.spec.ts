import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import type { NuevaZonaDomicilio } from '../../domain/zona-domicilio';
import { ZonaDomicilioPgRepository } from './zona-domicilio.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = 'cccccccccccccccccccccccc';
const SEDE2 = 'dddddddddddddddddddddddd';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('ZonaDomicilioPgRepository', () => {
  let base: BasePrueba;
  let repo: ZonaDomicilioPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ZonaDomicilioPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nueva = (name: string, fee: number, extra: Partial<NuevaZonaDomicilio> = {}): NuevaZonaDomicilio => ({
    sedeId: SEDE,
    name,
    fee,
    active: true,
    ...extra,
  });

  it('crear guarda la sede como cadena y devuelve ids como cadena con alias _id', async () => {
    const z = await enA(() => repo.crear(nueva(' Laureles ', 5000)));
    expect(z).toMatchObject({ sedeId: SEDE, name: 'Laureles', fee: 5000, active: true });
    expect(z._id).toBe(z.id);
    expect(z).not.toHaveProperty('businessId');
    expect(z).not.toHaveProperty('seq');
  });

  it('listarDeSede: de esa sede, solo activas si se pide, por tarifa y luego nombre', async () => {
    await enA(async () => {
      await repo.crear(nueva('Belén', 7000));
      await repo.crear(nueva('Laureles', 5000));
      await repo.crear(nueva('Calasanz', 5000));
      await repo.crear(nueva('Apagada', 3000, { active: false }));
      await repo.crear(nueva('Otra sede', 1000, { sedeId: SEDE2 }));
      expect((await repo.listarDeSede(SEDE, true)).map((z) => z.name)).toEqual(['Calasanz', 'Laureles', 'Belén']);
      expect((await repo.listarDeSede(SEDE, false)).map((z) => z.name)).toEqual(['Apagada', 'Calasanz', 'Laureles', 'Belén']);
    });
  });

  it('listarDeSede con la misma tarifa y nombre desempata por orden de creación', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva('Igual', 1000));
      const b = await repo.crear(nueva('Igual', 1000));
      expect((await repo.listarDeSede(SEDE, false)).map((z) => z.id)).toEqual([a.id, b.id]);
    });
  });

  it('actualizar solo toca nombre, tarifa y estado; sin cambios devuelve la zona; inexistente es null', async () => {
    await enA(async () => {
      const z = await repo.crear(nueva('A', 1000));
      expect(await repo.actualizar(z.id, { fee: 2000 })).toMatchObject({ name: 'A', fee: 2000, active: true, sedeId: SEDE });
      expect(await repo.actualizar(z.id, { name: 'B', active: false })).toMatchObject({ name: 'B', fee: 2000, active: false });
      const igual = await repo.actualizar(z.id, {});
      expect(igual).toMatchObject({ name: 'B', fee: 2000 });
      expect(await repo.actualizar(nuevoId(), { fee: 1 })).toBeNull();
    });
  });

  it('un id inválido no consulta', async () => {
    await enA(async () => {
      expect(await repo.buscarPorId('x')).toBeNull();
      expect(await repo.actualizar('x', { fee: 1 })).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve ni modifica las zonas de A', async () => {
    const z = await enA(() => repo.crear(nueva('De A', 1000)));
    expect(await enB(() => repo.listarDeSede(SEDE, false))).toEqual([]);
    expect(await enB(() => repo.buscarPorId(z.id))).toBeNull();
    expect(await enB(() => repo.actualizar(z.id, { name: 'Robada' }))).toBeNull();
    expect((await enA(() => repo.buscarPorId(z.id)))!.name).toBe('De A');
  });
});
