import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { ContadorPgRepository } from './contador.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';

describe('ContadorPgRepository', () => {
  let base: BasePrueba;
  let repo: ContadorPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ContadorPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('siguiente: upsert atómico que incrementa y devuelve el valor', async () => {
    expect(await en(A, () => repo.siguiente('sale:s1'))).toBe(1);
    expect(await en(A, () => repo.siguiente('sale:s1'))).toBe(2);
    expect(await en(A, () => repo.siguiente('sale:s1', 3))).toBe(5);
    expect(await en(A, () => repo.siguiente('sale:s2', 3))).toBe(3);
  });

  it('siguiente: llamadas concurrentes no repiten número', async () => {
    const n = await en(A, () => Promise.all(Array.from({ length: 8 }, () => repo.siguiente('sale:c'))));
    expect([...n].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('crearSiNoExiste: false si ya está', async () => {
    expect(await en(A, () => repo.crearSiNoExiste('idem:k', 5))).toBe(true);
    expect(await en(A, () => repo.crearSiNoExiste('idem:k', 9))).toBe(false);
    expect(await en(A, () => repo.siguiente('idem:k'))).toBe(6);
  });

  it('retomarSiMenorQue: condiciona al valor viejo; eliminar borra', async () => {
    await en(A, () => repo.crearSiNoExiste('idem:k', 50));
    expect(await en(A, () => repo.retomarSiMenorQue('idem:k', 100, 200))).toBe(true);
    expect(await en(A, () => repo.retomarSiMenorQue('idem:k', 100, 300))).toBe(false);
    expect(await en(A, () => repo.siguiente('idem:k'))).toBe(201);
    await en(A, () => repo.eliminar('idem:k'));
    expect(await en(A, () => repo.siguiente('idem:k'))).toBe(1);
  });

  it('aislamiento: el contador de B es independiente del de A', async () => {
    await en(A, () => repo.siguiente('sale:s1', 10));
    expect(await en(B, () => repo.siguiente('sale:s1'))).toBe(1);
    await en(B, () => repo.eliminar('sale:s1'));
    expect(await en(A, () => repo.siguiente('sale:s1'))).toBe(11);
    expect(await en(B, () => repo.retomarSiMenorQue('sale:s1', 100, 5))).toBe(false);
  });

  it('guarda Date.now() como candado de idempotencia (no cabe en int4)', async () => {
    const ahora = Date.now();
    expect(await en(A, () => repo.crearSiNoExiste('idem:cobro-1', ahora))).toBe(true);
    expect(await en(A, () => repo.retomarSiMenorQue('idem:cobro-1', ahora + 60_000, ahora))).toBe(true);
  });
});
