import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';

import { ExistenciaPgRepository } from './existencia.pg-repository';
import { TransaccionInventarioPg } from './unidad-pg';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const P1 = '68b0f3c2a1d4e5f6a7b8c9d0';
const P2 = '68b0f3c2a1d4e5f6a7b8c9d1';
const S1 = '68b0f3c2a1d4e5f6a7b8c9e0';
const S2 = '68b0f3c2a1d4e5f6a7b8c9e1';

describe('ExistenciaPgRepository', () => {
  let base: BasePrueba;
  let repo: ExistenciaPgRepository;
  let transaccion: TransaccionInventarioPg;
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ExistenciaPgRepository(base.servicio);
    transaccion = new TransaccionInventarioPg(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('sumar crea la fila si no existe y luego acumula (también negativos y fracciones)', async () => {
    await enA(async () => {
      expect((await repo.sumar(P1, S1, 8)).qty).toBe(8);
      expect((await repo.sumar(P1, S1, 2.5)).qty).toBe(10.5);
      const r = await repo.sumar(P1, S1, -4);
      expect(r).toMatchObject({ productId: P1, sedeId: S1, qty: 6.5 });
      expect(r._id).toBe(r.id);
      expect(await repo.listarDeProducto(P1)).toHaveLength(1);
    });
  });

  it('descontarSiHay descuenta solo si la existencia alcanza; si no, null y no cambia nada', async () => {
    await enA(async () => {
      await repo.sumar(P1, S1, 5);
      expect((await repo.descontarSiHay(P1, S1, 3))?.qty).toBe(2);
      expect(await repo.descontarSiHay(P1, S1, 3)).toBeNull();
      expect((await repo.descontarSiHay(P1, S1, 2))?.qty).toBe(0);
      expect(await repo.descontarSiHay(P1, S2, 1)).toBeNull();
      expect((await repo.buscar(P1, S1))?.qty).toBe(0);
    });
  });

  it('descontarSiHay concurrente: nunca deja la existencia negativa', async () => {
    await enA(async () => {
      await repo.sumar(P1, S1, 5);
      const r = await Promise.all(Array.from({ length: 8 }, () => repo.descontarSiHay(P1, S1, 1)));
      expect(r.filter(Boolean)).toHaveLength(5);
      expect((await repo.buscar(P1, S1))?.qty).toBe(0);
    });
  });

  it('buscar, existe y crear', async () => {
    await enA(async () => {
      expect(await repo.buscar(P1, S1)).toBeNull();
      expect(await repo.existe(P1, S1)).toBe(false);
      await repo.crear(P1, S1, 3);
      expect(await repo.existe(P1, S1)).toBe(true);
      expect((await repo.buscar(P1, S1))?.qty).toBe(3);
      await expect(repo.crear(P1, S1, 1)).rejects.toThrow();
    });
  });

  it('listar: la más reciente primero, y limita por sede o por las sedes permitidas', async () => {
    await enA(async () => {
      await repo.sumar(P1, S1, 1);
      await new Promise((r) => setTimeout(r, 5));
      await repo.sumar(P1, S2, 1);
      await new Promise((r) => setTimeout(r, 5));
      await repo.sumar(P2, S1, 1);
      expect((await repo.listar({})).map((e) => [e.productId, e.sedeId])).toEqual([
        [P2, S1],
        [P1, S2],
        [P1, S1],
      ]);
      expect(await repo.listar({ sedeId: S2 })).toHaveLength(1);
      expect(await repo.listar({ restringirA: [S1] })).toHaveLength(2);
      expect(await repo.listar({ restringirA: [] })).toHaveLength(0);
      expect(await repo.listar({ sedeId: S2, restringirA: [S1] })).toHaveLength(1);
    });
  });

  it('ponerEnCero y eliminarDeProducto', async () => {
    await enA(async () => {
      const e = await repo.sumar(P1, S1, 4);
      await repo.sumar(P1, S2, 2);
      await repo.ponerEnCero(e.id);
      expect((await repo.buscar(P1, S1))?.qty).toBe(0);
      await repo.eliminarDeProducto(P1);
      expect(await repo.listarDeProducto(P1)).toEqual([]);
    });
  });

  it('sumarPorProducto suma sedes; sin productos no consulta', async () => {
    await enA(async () => {
      await repo.sumar(P1, S1, 4);
      await repo.sumar(P1, S2, 2.5);
      await repo.sumar(P2, S1, 1);
      expect((await repo.sumarPorProducto([], {})).size).toBe(0);
      const todo = await repo.sumarPorProducto([P1, P2], {});
      expect(todo.get(P1)).toBe(6.5);
      expect(todo.get(P2)).toBe(1);
      expect((await repo.sumarPorProducto([P1], { sedeId: S2 })).get(P1)).toBe(2.5);
      expect((await repo.sumarPorProducto([P1], { restringirA: [S1] })).get(P1)).toBe(4);
    });
  });

  it('la unidad de trabajo agrupa escrituras: si el bloque falla, no queda nada', async () => {
    await enA(async () => {
      await repo.sumar(P1, S1, 5);
      await expect(
        transaccion.ejecutar(async (u) => {
          await repo.descontarSiHay(P1, S1, 3, u);
          expect((await repo.buscar(P1, S1, u))?.qty).toBe(2);
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect((await repo.buscar(P1, S1))?.qty).toBe(5);
      await transaccion.ejecutar(async (u) => {
        await repo.descontarSiHay(P1, S1, 3, u);
      });
      expect((await repo.buscar(P1, S1))?.qty).toBe(2);
    });
  });

  it('aislamiento: la empresa B no ve ni modifica las existencias de A', async () => {
    await enA(() => repo.sumar(P1, S1, 5));
    await en(B, async () => {
      expect(await repo.buscar(P1, S1)).toBeNull();
      expect(await repo.listar({})).toEqual([]);
      expect(await repo.descontarSiHay(P1, S1, 1)).toBeNull();
      expect((await repo.sumar(P1, S1, 7)).qty).toBe(7);
      await repo.eliminarDeProducto(P1);
    });
    expect((await enA(() => repo.buscar(P1, S1)))?.qty).toBe(5);
  });
});
