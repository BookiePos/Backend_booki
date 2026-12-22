import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { FolioPgRepository } from './folio.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';

describe('FolioPgRepository', () => {
  let base: BasePrueba;
  let repo: FolioPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new FolioPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('siguiente: crea el contador en 1 y luego suma de a uno', async () => {
    expect(await en(A, () => repo.siguiente('fe:900:SETP'))).toBe(1);
    expect(await en(A, () => repo.siguiente('fe:900:SETP'))).toBe(2);
    expect(await en(A, () => repo.leer('fe:900:SETP'))).toBe(2);
  });

  it('siguiente: llamadas concurrentes no repiten ni saltan números', async () => {
    const n = await en(A, () => Promise.all(Array.from({ length: 10 }, () => repo.siguiente('fe:c'))));
    expect([...n].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('devolver: solo si nadie tomó otro número después', async () => {
    await en(A, () => repo.siguiente('nc:1'));
    const dos = await en(A, () => repo.siguiente('nc:1'));
    await en(A, () => repo.siguiente('nc:1'));
    await en(A, () => repo.devolver('nc:1', dos)); // ya van 3: no devuelve
    expect(await en(A, () => repo.leer('nc:1'))).toBe(3);
    await en(A, () => repo.devolver('nc:1', 3));
    expect(await en(A, () => repo.leer('nc:1'))).toBe(2);
    expect(await en(A, () => repo.siguiente('nc:1'))).toBe(3);
  });

  it('subirA: crea si no existe y nunca baja el contador', async () => {
    await en(A, () => repo.subirA('nomina:900:NE', 7));
    expect(await en(A, () => repo.leer('nomina:900:NE'))).toBe(7);
    await en(A, () => repo.subirA('nomina:900:NE', 3));
    expect(await en(A, () => repo.leer('nomina:900:NE'))).toBe(7);
    await en(A, () => repo.subirA('nomina:900:NE', 12));
    expect(await en(A, () => repo.siguiente('nomina:900:NE'))).toBe(13);
  });

  it('fijar: pone el valor (también hacia abajo); leer da 0 si no existe', async () => {
    expect(await en(A, () => repo.leer('fe:x'))).toBe(0);
    await en(A, () => repo.fijar('fe:x', 40));
    await en(A, () => repo.fijar('fe:x', 9));
    expect(await en(A, () => repo.leer('fe:x'))).toBe(9);
  });

  it('el contador es bigint: guarda valores por encima de int4', async () => {
    await en(A, () => repo.fijar('fe:grande', 3_000_000_000));
    expect(await en(A, () => repo.siguiente('fe:grande'))).toBe(3_000_000_001);
  });

  it('aislamiento: el contador de B es independiente y B no toca el de A', async () => {
    await en(A, () => repo.fijar('fe:900:FE', 50));
    expect(await en(B, () => repo.leer('fe:900:FE'))).toBe(0);
    expect(await en(B, () => repo.siguiente('fe:900:FE'))).toBe(1);
    await en(B, () => repo.devolver('fe:900:FE', 50));
    await en(B, () => repo.fijar('fe:900:FE', 2));
    expect(await en(A, () => repo.leer('fe:900:FE'))).toBe(50);
  });
});
