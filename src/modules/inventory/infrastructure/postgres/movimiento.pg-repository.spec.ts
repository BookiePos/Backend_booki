import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import type { NuevoMovimiento } from '../../domain/existencias';
import { MovimientoPgRepository } from './movimiento.pg-repository';
import { TransaccionInventarioPg } from './unidad-pg';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const P1 = '68b0f3c2a1d4e5f6a7b8c9d0';
const P2 = '68b0f3c2a1d4e5f6a7b8c9d1';
const S1 = '68b0f3c2a1d4e5f6a7b8c9e0';
const S2 = '68b0f3c2a1d4e5f6a7b8c9e1';
const L1 = '68b0f3c2a1d4e5f6a7b8c9a0';

const mov = (o: Partial<NuevoMovimiento> = {}): NuevoMovimiento => ({
  type: 'entry',
  productId: P1,
  sedeId: S1,
  delta: 1,
  balanceAfter: 1,
  userId: 'u1',
  ...o,
});

const pausa = () => new Promise((r) => setTimeout(r, 5));

describe('MovimientoPgRepository', () => {
  let base: BasePrueba;
  let repo: MovimientoPgRepository;
  let transaccion: TransaccionInventarioPg;
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new MovimientoPgRepository(base.servicio);
    transaccion = new TransaccionInventarioPg(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('registrar: respeta el orden dado y devuelve planos con id string, _id y las referencias como cadena', async () => {
    const r = await enA(() =>
      repo.registrar(
        [
          mov({ type: 'merge_in', delta: 1.5, balanceAfter: 1.5, lotId: L1, unitCost: 10.25, note: ' nota ' }),
          mov({ type: 'merge_out', delta: -1, balanceAfter: 0.5 }),
        ],
        { ordenado: true },
      ),
    );
    expect(r.map((m) => m.type)).toEqual(['merge_in', 'merge_out']);
    expect(r[0]).toMatchObject({ productId: P1, sedeId: S1, lotId: L1, delta: 1.5, unitCost: 10.25, note: 'nota', userId: 'u1' });
    expect(r[0]!._id).toBe(r[0]!.id);
    expect(r[1]).not.toHaveProperty('lotId');
    expect(await enA(() => repo.registrar([]))).toEqual([]);
  });

  it('registrar dentro de una unidad se revierte si el bloque falla', async () => {
    await enA(async () => {
      await expect(
        transaccion.ejecutar(async (u) => {
          await repo.registrar([mov()], { unidad: u });
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect((await repo.listarPaginado({}, 1, 10)).total).toBe(0);
    });
  });

  it('resumenDeMuestra: lo sembrado y las bajas; null si no hay muestra', async () => {
    await enA(async () => {
      expect(await repo.resumenDeMuestra(P1, S1)).toBeNull();
      await repo.registrar([
        mov({ type: 'sample', delta: 10, balanceAfter: 10 }),
        mov({ type: 'sample', delta: 5, balanceAfter: 15 }),
        mov({ type: 'sample', delta: -3, balanceAfter: 12 }),
        mov({ type: 'sample', delta: -1, balanceAfter: 11 }),
        mov({ type: 'sample', sedeId: S2, delta: 99, balanceAfter: 99 }),
        mov({ type: 'entry', delta: 7, balanceAfter: 18 }),
      ]);
      expect(await repo.resumenDeMuestra(P1, S1)).toEqual({ sembrado: 15, bajas: 2 });
      expect(await repo.resumenDeMuestra(P2, S1)).toBeNull();
    });
  });

  it('notasDeSalidasDeProduccion: solo production_out de ese lote', async () => {
    await enA(async () => {
      await repo.registrar([
        mov({ type: 'production_out', lotId: L1, note: 'Producción OP-1' }),
        mov({ type: 'production_out', lotId: L1 }),
        mov({ type: 'entry', lotId: L1, note: 'otra' }),
        mov({ type: 'production_out', note: 'sin lote' }),
      ]);
      const notas = await repo.notasDeSalidasDeProduccion(L1);
      expect(notas).toHaveLength(2);
      expect(notas).toContain('Producción OP-1');
      expect(notas).toContain(undefined);
    });
  });

  it('tieneHistoriaReal: ignora muestra y ventas', async () => {
    await enA(async () => {
      await repo.registrar([mov({ type: 'sample' }), mov({ type: 'sale' }), mov({ type: 'sale_void' })]);
      expect(await repo.tieneHistoriaReal(P1)).toBe(false);
      await repo.registrar([mov({ type: 'adjust_in' })]);
      expect(await repo.tieneHistoriaReal(P1)).toBe(true);
      expect(await repo.tieneHistoriaReal(P2)).toBe(false);
    });
  });

  it('listarPaginado: el más reciente primero, con total, página y filtros', async () => {
    await enA(async () => {
      for (let i = 1; i <= 5; i++) {
        await repo.registrar([mov({ delta: i, balanceAfter: i, type: i % 2 ? 'entry' : 'waste' })]);
        await pausa();
      }
      await repo.registrar([mov({ productId: P2, sedeId: S2, delta: 100, balanceAfter: 100 })]);
      const p1 = await repo.listarPaginado({ productoId: P1 }, 1, 2);
      expect(p1.total).toBe(5);
      expect(p1.rows.map((m) => m.delta)).toEqual([5, 4]);
      expect((await repo.listarPaginado({ productoId: P1 }, 3, 2)).rows.map((m) => m.delta)).toEqual([1]);
      expect((await repo.listarPaginado({ productoId: P1, type: 'waste' }, 1, 10)).total).toBe(2);
      expect((await repo.listarPaginado({ sedeId: S2 }, 1, 10)).rows.map((m) => m.delta)).toEqual([100]);
      expect((await repo.listarPaginado({ restringirA: [S1] }, 1, 10)).total).toBe(5);
      expect((await repo.listarPaginado({ restringirA: [] }, 1, 10)).total).toBe(0);
      expect((await repo.listarPaginado({}, 1, 10)).total).toBe(6);
    });
  });

  it('listarMermas: solo waste, con rango de fechas y tope, el más reciente primero', async () => {
    await enA(async () => {
      await repo.registrar([mov({ type: 'waste', delta: -1 })]);
      await pausa();
      const desde = new Date();
      await pausa();
      await repo.registrar([mov({ type: 'waste', delta: -2 })]);
      await pausa();
      await repo.registrar([mov({ type: 'waste', delta: -3 })]);
      await repo.registrar([mov({ type: 'entry' })]);
      expect((await repo.listarMermas({ tope: 10 })).map((m) => m.delta)).toEqual([-3, -2, -1]);
      expect((await repo.listarMermas({ tope: 10, desde })).map((m) => m.delta)).toEqual([-3, -2]);
      expect((await repo.listarMermas({ tope: 1 })).map((m) => m.delta)).toEqual([-3]);
      expect(await repo.listarMermas({ tope: 10, hasta: new Date('2000-01-01') })).toEqual([]);
      expect(await repo.listarMermas({ tope: 10, sedeId: S2 })).toEqual([]);
    });
  });

  it('eliminarDeProducto borra todo el kardex de ese producto', async () => {
    await enA(async () => {
      await repo.registrar([mov(), mov({ productId: P2 })]);
      await repo.eliminarDeProducto(P1);
      expect((await repo.listarPaginado({}, 1, 10)).rows.map((m) => m.productId)).toEqual([P2]);
    });
  });

  it('aislamiento: la empresa B no ve ni modifica el kardex de A', async () => {
    await enA(() => repo.registrar([mov({ type: 'waste' })]));
    await en(B, async () => {
      expect((await repo.listarPaginado({}, 1, 10)).total).toBe(0);
      expect(await repo.listarMermas({ tope: 10 })).toEqual([]);
      expect(await repo.tieneHistoriaReal(P1)).toBe(false);
      expect(await repo.resumenDeMuestra(P1, S1)).toBeNull();
      await repo.eliminarDeProducto(P1);
    });
    expect((await enA(() => repo.listarPaginado({}, 1, 10))).total).toBe(1);
  });

  it('un usuario en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.registrar([mov({ userId: '' })])).rejects.toBeInstanceOf(Error);
    });
  });
});
