import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { EmisorDuplicadoError } from '../../domain/sede';
import { EmisorDeSedePgRepository } from './emisor-de-sede.pg-repository';
import { fiscalEmitters } from './sedes.schema';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';

describe('EmisorDeSedePgRepository', () => {
  let base: BasePrueba;
  let repo: EmisorDeSedePgRepository;
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new EmisorDeSedePgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('lee por id y por NIT con id string, y null si no existe', async () => {
    await enA(async () => {
      const creado = await repo.crear({ nit: '900-1', nitNorm: '900' });
      expect(await repo.buscarPorId(creado.id)).toMatchObject({ id: creado.id, nitNorm: '900', nit: '900-1' });
      expect(await repo.buscarPorNit('900')).toMatchObject({ id: creado.id });
      expect(await repo.buscarPorNit('901')).toBeNull();
      expect(await repo.buscarPorId('68b0f3c2a1d4e5f6a7b8c9d0')).toBeNull();
    });
  });

  it('crear parte sin configuración y nunca devuelve secretos ni la empresa', async () => {
    await base.db.insert(fiscalEmitters).values({
      id: '68b0f3c2a1d4e5f6a7b8c9d0',
      businessId: A,
      nit: '800',
      nitNorm: '800',
      facturaPin: { iv: 'i', tag: 't', data: 'd', v: 1 },
      certPasswordCifrada: { iv: 'i', tag: 't', data: 'd', v: 1 },
    });
    await enA(async () => {
      const nuevo = await repo.crear({
        nit: '900',
        nitNorm: '900',
        razonSocial: ' Mi Negocio ',
        emailFacturacion: 'X@Y.CO',
      });
      expect(nuevo).toMatchObject({
        razonSocial: 'Mi Negocio',
        emailFacturacion: 'x@y.co',
        tipoAmbiente: '2',
        habilitado: false,
      });
      const existente = await repo.buscarPorNit('800');
      expect(existente).not.toHaveProperty('facturaPin');
      expect(existente).not.toHaveProperty('certPasswordCifrada');
      expect(existente).not.toHaveProperty('businessId');
    });
  });

  it('crear traduce el índice único del NIT a un error de dominio', async () => {
    await enA(async () => {
      await repo.crear({ nit: '900', nitNorm: '900' });
      await expect(repo.crear({ nit: '900', nitNorm: '900' })).rejects.toBeInstanceOf(EmisorDuplicadoError);
    });
    // El mismo NIT en otra empresa es otro emisor.
    await en(B, async () => {
      await expect(repo.crear({ nit: '900', nitNorm: '900' })).resolves.toMatchObject({ nitNorm: '900' });
    });
  });

  it('actualizarDatos solo toca ese NIT, pone y quita campos', async () => {
    await enA(async () => {
      const e = await repo.crear({ nit: '900', nitNorm: '900', razonSocial: 'Vieja', direccion: 'Calle 1' });
      await repo.actualizarDatos(e.id, '999', { razonSocial: 'Pirata' }, []);
      expect(await repo.buscarPorId(e.id)).toMatchObject({ razonSocial: 'Vieja' });
      await repo.actualizarDatos(e.id, '900', { razonSocial: 'X' }, ['direccion']);
      const r = await repo.buscarPorId(e.id);
      expect(r).toMatchObject({ razonSocial: 'X' });
      expect(r).not.toHaveProperty('direccion');
      await repo.actualizarDatos(e.id, '900', {}, []);
      await repo.actualizarDatos(e.id, '900', {}, ['razonSocial', 'nitNorm']);
      const r2 = await repo.buscarPorId(e.id);
      expect(r2).not.toHaveProperty('razonSocial');
      expect(r2).toMatchObject({ nitNorm: '900' });
    });
  });

  it('aislamiento: la empresa B no ve ni modifica los emisores de A', async () => {
    const e = await enA(() => repo.crear({ nit: '900', nitNorm: '900', razonSocial: 'De A' }));
    await en(B, async () => {
      expect(await repo.buscarPorId(e.id)).toBeNull();
      expect(await repo.buscarPorNit('900')).toBeNull();
      await repo.actualizarDatos(e.id, '900', { razonSocial: 'Hackeado' }, ['nitDv']);
    });
    expect(await enA(() => repo.buscarPorId(e.id))).toMatchObject({ razonSocial: 'De A' });
  });
});
