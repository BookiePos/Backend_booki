import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import type { NuevoLote } from '../../domain/existencias';
import { LotePgRepository } from './lote.pg-repository';
import { esConflictoTransitorio, TransaccionInventarioPg } from './unidad-pg';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const P1 = '68b0f3c2a1d4e5f6a7b8c9d0';
const P2 = '68b0f3c2a1d4e5f6a7b8c9d1';
const S1 = '68b0f3c2a1d4e5f6a7b8c9e0';
const S2 = '68b0f3c2a1d4e5f6a7b8c9e1';

const lote = (o: Partial<NuevoLote> = {}): NuevoLote => ({
  productId: P1,
  sedeId: S1,
  lotCode: 'L1',
  expiresAt: null,
  qty: 10,
  initialQty: 10,
  unitCost: 100,
  receivedAt: new Date('2026-01-01T00:00:00Z'),
  ...o,
});

describe('LotePgRepository', () => {
  let base: BasePrueba;
  let repo: LotePgRepository;
  let transaccion: TransaccionInventarioPg;
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new LotePgRepository(base.servicio);
    transaccion = new TransaccionInventarioPg(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('crear devuelve plano con id string, _id y sin vencimiento si es null', async () => {
    const l = await enA(() => repo.crear(lote({ supplierId: P2, supplier: ' Don Pepe ' })));
    expect(l).toMatchObject({ productId: P1, sedeId: S1, lotCode: 'L1', qty: 10, unitCost: 100, supplierId: P2, supplier: 'Don Pepe' });
    expect(l._id).toBe(l.id);
    expect(l).not.toHaveProperty('expiresAt');
    expect(l).not.toHaveProperty('businessId');
  });

  it('crear con vencimiento y cantidades fraccionarias, sin redondear', async () => {
    const exp = new Date('2026-03-01T00:00:00Z');
    const l = await enA(() => repo.crear(lote({ expiresAt: exp, qty: 2.375, initialQty: 2.375, unitCost: 1234.5678 })));
    expect(l).toMatchObject({ qty: 2.375, unitCost: 1234.5678 });
    expect(l.expiresAt).toEqual(exp);
  });

  it('buscarPorIds ignora ids inválidos; buscarDeProductoEnSede exige producto y sede', async () => {
    await enA(async () => {
      const l = await repo.crear(lote());
      expect(await repo.buscarPorIds(['xx'])).toEqual([]);
      expect((await repo.buscarPorIds([l.id, 'xx'])).map((x) => x.id)).toEqual([l.id]);
      expect(await repo.buscarDeProductoEnSede('xx', P1, S1)).toBeNull();
      expect((await repo.buscarDeProductoEnSede(l.id, P1, S1))?.id).toBe(l.id);
      expect(await repo.buscarDeProductoEnSede(l.id, P2, S1)).toBeNull();
      expect(await repo.buscarDeProductoEnSede(l.id, P1, S2)).toBeNull();
    });
  });

  it('sumarAExistente suma qty e initialQty al lote con ese código y vencimiento; null si no hay', async () => {
    await enA(async () => {
      const exp = new Date('2026-03-01T00:00:00Z');
      await repo.crear(lote({ expiresAt: exp }));
      await repo.crear(lote({ lotCode: 'L2' }));
      const clave = { productoId: P1, sedeId: S1, lotCode: 'L1', expiresAt: exp };
      expect(await repo.sumarAExistente({ ...clave, expiresAt: null }, 4)).toBeNull();
      expect(await repo.sumarAExistente({ ...clave, lotCode: 'NO' }, 4)).toBeNull();
      expect(await repo.sumarAExistente(clave, 4)).toMatchObject({ qty: 14, initialQty: 14 });
      // Sin vencimiento: `expiresAt: null` casa con los lotes sin fecha.
      expect(await repo.sumarAExistente({ ...clave, lotCode: 'L2', expiresAt: null }, 1.5)).toMatchObject({ qty: 11.5, initialQty: 11.5 });
    });
  });

  it('buscarPorCodigo: texto literal sin distinguir mayúsculas, recientes primero, con tope y sedes', async () => {
    await enA(async () => {
      await repo.crear(lote({ lotCode: 'ABC-1', receivedAt: new Date('2026-01-01') }));
      await repo.crear(lote({ lotCode: 'xabc-2', receivedAt: new Date('2026-02-01'), sedeId: S2 }));
      await repo.crear(lote({ lotCode: 'a_c%', receivedAt: new Date('2026-03-01') }));
      expect((await repo.buscarPorCodigo('abc', null, 10)).map((l) => l.lotCode)).toEqual(['xabc-2', 'ABC-1']);
      expect((await repo.buscarPorCodigo('abc', null, 1)).map((l) => l.lotCode)).toEqual(['xabc-2']);
      expect((await repo.buscarPorCodigo('abc', [S1], 10)).map((l) => l.lotCode)).toEqual(['ABC-1']);
      expect(await repo.buscarPorCodigo('abc', [], 10)).toEqual([]);
      // `_` y `%` son texto, no comodines.
      expect((await repo.buscarPorCodigo('a_c', null, 10)).map((l) => l.lotCode)).toEqual(['a_c%']);
      expect(await repo.buscarPorCodigo('(a+)+$', null, 10)).toEqual([]);
    });
  });

  it('buscarDeProductoPorCodigo: código exacto del producto', async () => {
    await enA(async () => {
      await repo.crear(lote({ lotCode: 'OP-1' }));
      await repo.crear(lote({ lotCode: 'OP-1', productId: P2 }));
      await repo.crear(lote({ lotCode: 'OP-10' }));
      const r = await repo.buscarDeProductoPorCodigo(P1, 'OP-1');
      expect(r).toHaveLength(1);
      expect(r[0]?.productId).toBe(P1);
    });
  });

  it('listarAbiertos: solo con cantidad, de ese producto y sede; fijarCantidad y devolver', async () => {
    await enA(async () => {
      const a = await repo.crear(lote({ lotCode: 'A' }));
      await repo.crear(lote({ lotCode: 'B', qty: 0 }));
      await repo.crear(lote({ lotCode: 'C', sedeId: S2 }));
      expect((await repo.listarAbiertos(P1, S1)).map((l) => l.lotCode)).toEqual(['A']);
      await repo.fijarCantidad(a.id, 3);
      expect((await repo.buscarDeProductoEnSede(a.id, P1, S1))?.qty).toBe(3);
      await repo.devolver(a.id, 2.5);
      expect((await repo.buscarDeProductoEnSede(a.id, P1, S1))?.qty).toBe(5.5);
    });
  });

  it('FEFO dentro de una unidad: listarAbiertos bloquea y el consumo completo es atómico', async () => {
    await enA(async () => {
      const exp = new Date('2026-03-01');
      const a = await repo.crear(lote({ lotCode: 'A', expiresAt: exp }));
      await expect(
        transaccion.ejecutar(async (u) => {
          const abiertos = await repo.listarAbiertos(P1, S1, u);
          await repo.fijarCantidad(abiertos[0]!.id, 4, u);
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect((await repo.buscarDeProductoEnSede(a.id, P1, S1))?.qty).toBe(10);
      await transaccion.ejecutar(async (u) => {
        const abiertos = await repo.listarAbiertos(P1, S1, u);
        await repo.fijarCantidad(abiertos[0]!.id, 4, u);
      });
      expect((await repo.buscarDeProductoEnSede(a.id, P1, S1))?.qty).toBe(4);
    });
  });

  it('listarVigentes: con cantidad, de un producto, por sede o sedes permitidas', async () => {
    await enA(async () => {
      await repo.crear(lote({ lotCode: 'A' }));
      await repo.crear(lote({ lotCode: 'B', sedeId: S2 }));
      await repo.crear(lote({ lotCode: 'C', qty: 0 }));
      await repo.crear(lote({ lotCode: 'D', productId: P2 }));
      expect(await repo.listarVigentes({ productoId: P1 })).toHaveLength(2);
      expect(await repo.listarVigentes({ productoId: P1, sedeId: S2 })).toHaveLength(1);
      expect(await repo.listarVigentes({ productoId: P1, restringirA: [S1] })).toHaveLength(1);
      expect(await repo.listarVigentes({ productoId: P1, restringirA: [] })).toHaveLength(0);
    });
  });

  it('listarPorEstado: vencidos, por vencer y vigentes (los sin fecha son vigentes), con tope', async () => {
    await enA(async () => {
      const ahora = new Date('2026-01-10T00:00:00Z');
      const limite = new Date('2026-01-20T00:00:00Z');
      await repo.crear(lote({ lotCode: 'vencido', expiresAt: new Date('2026-01-05') }));
      await repo.crear(lote({ lotCode: 'por-vencer', expiresAt: new Date('2026-01-15') }));
      await repo.crear(lote({ lotCode: 'borde', expiresAt: limite }));
      await repo.crear(lote({ lotCode: 'lejano', expiresAt: new Date('2026-06-01') }));
      await repo.crear(lote({ lotCode: 'sin-fecha' }));
      await repo.crear(lote({ lotCode: 'vacio', expiresAt: new Date('2026-01-05'), qty: 0 }));
      const codigos = async (estado?: 'all' | 'expired' | 'expiring' | 'ok', extra = {}) =>
        (await repo.listarPorEstado({ ahora, limite, tope: 500, estado, ...extra })).map((l) => l.lotCode).sort();
      expect(await codigos('expired')).toEqual(['vencido']);
      expect(await codigos('expiring')).toEqual(['borde', 'por-vencer']);
      expect(await codigos('ok')).toEqual(['lejano', 'sin-fecha']);
      expect(await codigos('all')).toHaveLength(5);
      expect(await codigos(undefined, { productoId: P2 })).toEqual([]);
      expect(await codigos(undefined, { productoId: 'xx' })).toHaveLength(5);
      expect(await repo.listarPorEstado({ ahora, limite, tope: 2 })).toHaveLength(2);
    });
  });

  it('listarQueVencenAntesDe: el que primero vence primero; sin fecha o sin cantidad no entran', async () => {
    await enA(async () => {
      await repo.crear(lote({ lotCode: 'tarde', expiresAt: new Date('2026-01-15') }));
      await repo.crear(lote({ lotCode: 'pronto', expiresAt: new Date('2026-01-05') }));
      await repo.crear(lote({ lotCode: 'fuera', expiresAt: new Date('2026-03-01') }));
      await repo.crear(lote({ lotCode: 'sin-fecha' }));
      await repo.crear(lote({ lotCode: 'vacio', expiresAt: new Date('2026-01-01'), qty: 0 }));
      const r = await repo.listarQueVencenAntesDe({ limite: new Date('2026-02-01') });
      expect(r.map((l) => l.lotCode)).toEqual(['pronto', 'tarde']);
    });
  });

  it('resumenPorProductoYSede: cuenta, próximo vencimiento y valor Σ qty × costo', async () => {
    await enA(async () => {
      await repo.crear(lote({ lotCode: 'A', qty: 2, unitCost: 10.5, expiresAt: new Date('2026-03-01') }));
      await repo.crear(lote({ lotCode: 'B', qty: 3, unitCost: 20, expiresAt: new Date('2026-02-01') }));
      await repo.crear(lote({ lotCode: 'C', qty: 1, unitCost: 5 }));
      await repo.crear(lote({ lotCode: 'D', qty: 0, unitCost: 99 }));
      await repo.crear(lote({ lotCode: 'E', sedeId: S2, qty: 4, unitCost: 2 }));
      const r = await repo.resumenPorProductoYSede({});
      const s1 = r.find((x) => x.sedeId === S1)!;
      expect(s1).toMatchObject({ productId: P1, lotCount: 3, value: 86 });
      expect(s1.nextExpiresAt).toEqual(new Date('2026-02-01'));
      const s2 = r.find((x) => x.sedeId === S2)!;
      expect(s2).toMatchObject({ lotCount: 1, nextExpiresAt: null, value: 8 });
      expect(await repo.resumenPorProductoYSede({ sedeId: S2 })).toHaveLength(1);
    });
  });

  it('reasignarProducto mueve los lotes y cuenta; eliminarDeProducto los borra', async () => {
    await enA(async () => {
      await repo.crear(lote({ lotCode: 'A' }));
      await repo.crear(lote({ lotCode: 'B' }));
      expect(await repo.reasignarProducto(P1, P2)).toBe(2);
      expect(await repo.reasignarProducto(P1, P2)).toBe(0);
      expect(await repo.listarAbiertos(P2, S1)).toHaveLength(2);
      await repo.eliminarDeProducto(P2);
      expect(await repo.listarAbiertos(P2, S1)).toEqual([]);
    });
  });

  it('aislamiento: la empresa B no ve ni modifica los lotes de A', async () => {
    const l = await enA(() => repo.crear(lote()));
    await en(B, async () => {
      expect(await repo.buscarPorIds([l.id])).toEqual([]);
      expect(await repo.listarAbiertos(P1, S1)).toEqual([]);
      expect(await repo.buscarPorCodigo('L1', null, 10)).toEqual([]);
      expect(await repo.sumarAExistente({ productoId: P1, sedeId: S1, lotCode: 'L1', expiresAt: null }, 5)).toBeNull();
      await repo.fijarCantidad(l.id, 0);
      await repo.devolver(l.id, 50);
      expect(await repo.reasignarProducto(P1, P2)).toBe(0);
      await repo.eliminarDeProducto(P1);
      expect(await repo.resumenPorProductoYSede({})).toEqual([]);
    });
    expect((await enA(() => repo.buscarDeProductoEnSede(l.id, P1, S1)))?.qty).toBe(10);
  });

  it('FEFO: lotes creados juntos en una transacción salen en orden de inserción, siempre (auditoría)', async () => {
    const codigos = Array.from({ length: 12 }, (_, i) => `L${String(i).padStart(2, '0')}`);
    await enA(() =>
      transaccion.ejecutar(async (u) => {
        for (const lotCode of codigos) await repo.crear(lote({ lotCode }), u);
      }),
    );
    const abiertos = await enA(() => repo.listarAbiertos(P1, S1));
    expect(abiertos.map((l) => l.lotCode)).toEqual(codigos);
    expect(abiertos[0]).not.toHaveProperty('seq');
  });

  it('la transacción reintenta un interbloqueo (40P01) y no reintenta otros errores', async () => {
    let llamadas = 0;
    const r = await enA(() =>
      transaccion.ejecutar(async () => {
        llamadas++;
        if (llamadas < 3) throw Object.assign(new Error('deadlock'), { cause: { code: '40P01' } });
        return 'ok';
      }),
    );
    expect([r, llamadas]).toEqual(['ok', 3]);
    let otras = 0;
    await expect(
      enA(() =>
        transaccion.ejecutar(async () => {
          otras++;
          throw Object.assign(new Error('duplicado'), { code: '23505' });
        }),
      ),
    ).rejects.toThrow('duplicado');
    expect(otras).toBe(1);
    expect(esConflictoTransitorio({ code: '40001' })).toBe(true);
    expect(esConflictoTransitorio(null)).toBe(false);
  });

  it('un código de lote en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.crear(lote({ lotCode: '' }))).rejects.toBeInstanceOf(Error);
    });
  });
});
