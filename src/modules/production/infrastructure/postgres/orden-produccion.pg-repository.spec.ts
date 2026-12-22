import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import type { CierreOrden, NuevaOrdenProduccion } from '../../domain/produccion';
import { OrdenProduccionPgRepository } from './orden-produccion.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';
const PAN = '333333333333333333333333';
const HARINA = '444444444444444444444444';

const renglon = { productId: HARINA, description: 'Harina', unit: 'kg', qty: 25, qtyConsumed: 0, unitCost: 0, subtotal: 0 };
const cierre = (extra: Partial<CierreOrden> = {}): CierreOrden => ({
  producedQty: 114,
  extraCost: 30_000,
  packagingCost: 0,
  lotCode: 'OP-OP-000001',
  expiresAt: '2026-10-20',
  note: 'n',
  completedAt: new Date('2026-10-13T10:00:00Z'),
  completedByEmail: 'a@b.co',
  consumidos: [25, 0.5],
  ...extra,
});

describe('OrdenProduccionPgRepository', () => {
  let base: BasePrueba;
  let repo: OrdenProduccionPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new OrdenProduccionPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  let n = 0;
  const nueva = (extra: Partial<NuevaOrdenProduccion> = {}): NuevaOrdenProduccion => ({
    number: `OP-${String(++n).padStart(6, '0')}`,
    sedeId: SEDE,
    status: 'draft',
    date: '2026-10-13',
    productId: PAN,
    productName: 'Pan',
    unit: 'und',
    plannedQty: 120,
    producedQty: 0,
    lines: [renglon, { ...renglon, description: 'Sal', qty: 0.5 }],
    extraCost: 0,
    packagingCost: 0,
    materialsCost: 0,
    totalCost: 0,
    unitCost: 0,
    createdByEmail: 'a@b.co',
    ...extra,
  });

  it('crear devuelve ids como texto, alias _id, insumos y sin campos nulos ni internos', async () => {
    const bom = nuevoId();
    const o = await enA(() => repo.crear(nueva({ bomId: bom })));
    expect(o.id).toMatch(/^[0-9a-f]{24}$/);
    expect(o._id).toBe(o.id);
    expect([o.sedeId, o.productId, o.bomId]).toEqual([SEDE, PAN, bom]);
    expect(o.lines).toHaveLength(2);
    expect(o.lines[0]).toEqual(renglon);
    for (const k of ['lotCode', 'expiresAt', 'completedAt', 'completedByEmail', 'note', 'seq', 'businessId']) expect(k in o).toBe(false);
    const sinReceta = await enA(() => repo.crear(nueva()));
    expect('bomId' in sinReceta).toBe(false);
  });

  it('el número es único por empresa', async () => {
    await enA(() => repo.crear(nueva({ number: 'OP-X' })));
    await expect(enA(() => repo.crear(nueva({ number: 'OP-X' })))).rejects.toThrow();
    await expect(enB(() => repo.crear(nueva({ number: 'OP-X' })))).resolves.toMatchObject({ number: 'OP-X' });
  });

  it('listar filtra por sedes y estado, la más reciente primero (aun creadas a la vez)', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva());
      const b = await repo.crear(nueva({ status: 'done' }));
      const c = await repo.crear(nueva({ sedeId: SEDE2 }));
      expect((await repo.listar({ sedeIds: null })).map((o) => o.id)).toEqual([c.id, b.id, a.id]);
      expect((await repo.listar({ sedeIds: [SEDE], estado: 'done' })).map((o) => o.id)).toEqual([b.id]);
      expect(await repo.listar({ sedeIds: [] })).toEqual([]);
    });
  });

  it('buscarPorId y buscarPorNumeros', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva({ number: 'OP-1' }));
      await repo.crear(nueva({ number: 'OP-2' }));
      expect(await repo.buscarPorId('no-es-un-id')).toBeNull();
      expect(await repo.buscarPorId(nuevoId())).toBeNull();
      expect((await repo.buscarPorId(a.id))!.number).toBe('OP-1');
      expect((await repo.buscarPorNumeros(['OP-1', 'OP-9'])).map((o) => o.number)).toEqual(['OP-1']);
      expect(await repo.buscarPorNumeros([])).toEqual([]);
    });
  });

  it('actualizar con insumos nuevos los reemplaza y quita la receta de origen; lo que no viene no se toca', async () => {
    await enA(async () => {
      const o = await repo.crear(nueva({ bomId: nuevoId(), note: 'nota' }));
      const r = await repo.actualizar(o.id, {
        plannedQty: 60,
        insumos: { lines: [{ ...renglon, qty: 12 }], extraCost: 1, packagingCost: 2, bomId: undefined },
      });
      expect(r).toMatchObject({ plannedQty: 60, extraCost: 1, packagingCost: 2, note: 'nota' });
      expect(r!.lines).toEqual([{ ...renglon, qty: 12 }]);
      expect('bomId' in r!).toBe(false);
      expect((await repo.actualizar(o.id, { note: '' }))!.note).toBe('');
      expect((await repo.actualizar(o.id, {}))!.plannedQty).toBe(60);
      expect(await repo.actualizar(nuevoId(), { note: 'x' })).toBeNull();
    });
  });

  it('cambiarEstado fija el estado o devuelve null', async () => {
    await enA(async () => {
      const o = await repo.crear(nueva());
      expect((await repo.cambiarEstado(o.id, 'in_progress'))!.status).toBe('in_progress');
      expect(await repo.cambiarEstado(nuevoId(), 'done')).toBeNull();
    });
  });

  it('reservarCierre marca la orden terminada, fija lo producido y lo consumido de cada insumo', async () => {
    await enA(async () => {
      const o = await repo.crear(nueva({ status: 'in_progress' }));
      const r = await repo.reservarCierre(o.id, cierre());
      expect(r).toMatchObject({
        id: o.id,
        status: 'done',
        producedQty: 114,
        extraCost: 30_000,
        lotCode: 'OP-OP-000001',
        expiresAt: '2026-10-20',
        note: 'n',
        completedByEmail: 'a@b.co',
      });
      expect(r!.completedAt).toEqual(new Date('2026-10-13T10:00:00Z'));
      expect(r!.lines.map((l) => l.qtyConsumed)).toEqual([25, 0.5]);
      expect(r!.lines[0]).toMatchObject({ description: 'Harina', qty: 25 });
    });
  });

  it('reservarCierre devuelve null si la orden ya está cerrada (idempotente) o no existe', async () => {
    await enA(async () => {
      const o = await repo.crear(nueva());
      expect(await repo.reservarCierre(o.id, cierre())).not.toBeNull();
      expect(await repo.reservarCierre(o.id, cierre({ producedQty: 1 }))).toBeNull();
      expect((await repo.buscarPorId(o.id))!.producedQty).toBe(114);
      expect(await repo.reservarCierre(nuevoId(), cierre())).toBeNull();
      const anulada = await repo.crear(nueva({ status: 'cancelled' }));
      expect(await repo.reservarCierre(anulada.id, cierre())).toBeNull();
    });
  });

  it('dos cierres a la vez: solo uno gana', async () => {
    const o = await enA(() => repo.crear(nueva()));
    const r = await enA(() =>
      Promise.all([repo.reservarCierre(o.id, cierre({ producedQty: 100 })), repo.reservarCierre(o.id, cierre({ producedQty: 200 }))]),
    );
    expect(r.filter(Boolean)).toHaveLength(1);
    const ganadora = r.find(Boolean)!;
    expect((await enA(() => repo.buscarPorId(o.id)))!.producedQty).toBe(ganadora.producedQty);
  });

  it('registrarCosteo fija el costeo y el de cada renglón', async () => {
    await enA(async () => {
      const o = await repo.crear(nueva());
      const r = await repo.registrarCosteo(o.id, {
        materialsCost: 78_000,
        totalCost: 117_960,
        unitCost: 983,
        renglones: [{ subtotal: 78_000, unitCost: 3_120 }],
      });
      expect(r).toMatchObject({ materialsCost: 78_000, totalCost: 117_960, unitCost: 983 });
      expect(r!.lines[0]).toMatchObject({ subtotal: 78_000, unitCost: 3_120, description: 'Harina' });
      // Sin costeo para el segundo renglón, queda como estaba.
      expect(r!.lines[1]).toEqual({ ...renglon, description: 'Sal', qty: 0.5 });
      expect(await repo.registrarCosteo(nuevoId(), { materialsCost: 0, totalCost: 0, unitCost: 0, renglones: [] })).toBeNull();
    });
  });

  it('ultimasTerminadasPorProducto da la última por completedAt de cada producto, solo terminadas', async () => {
    await enA(async () => {
      const otro = nuevoId();
      const vieja = await repo.crear(nueva({ number: 'OP-V' }));
      const nuevaOp = await repo.crear(nueva({ number: 'OP-N' }));
      const deOtro = await repo.crear(nueva({ number: 'OP-O', productId: otro }));
      await repo.crear(nueva({ number: 'OP-B' })); // borrador: no cuenta
      await repo.reservarCierre(vieja.id, cierre({ completedAt: new Date('2026-10-01T00:00:00Z') }));
      await repo.reservarCierre(nuevaOp.id, cierre({ completedAt: new Date('2026-10-12T00:00:00Z'), producedQty: 120 }));
      await repo.reservarCierre(deOtro.id, cierre());
      await repo.registrarCosteo(nuevaOp.id, { materialsCost: 1, totalCost: 117_960, unitCost: 983, renglones: [] });
      const r = await repo.ultimasTerminadasPorProducto([PAN, otro, nuevoId()]);
      expect(r).toHaveLength(2);
      const pan = r.find((x) => x.productId === PAN)!;
      expect(pan).toEqual({
        productId: PAN,
        id: nuevaOp.id,
        number: 'OP-N',
        date: '2026-10-13',
        completedAt: new Date('2026-10-12T00:00:00Z'),
        producedQty: 120,
        unitCost: 983,
        totalCost: 117_960,
      });
      expect(await repo.ultimasTerminadasPorProducto([])).toEqual([]);
    });
  });

  it('aislamiento: la empresa B no ve ni modifica órdenes de A', async () => {
    const o = await enA(() => repo.crear(nueva()));
    await enB(async () => {
      expect(await repo.buscarPorId(o.id)).toBeNull();
      expect(await repo.listar({ sedeIds: null })).toEqual([]);
      expect(await repo.buscarPorNumeros([o.number])).toEqual([]);
      expect(await repo.actualizar(o.id, { note: 'x' })).toBeNull();
      expect(await repo.cambiarEstado(o.id, 'cancelled')).toBeNull();
      expect(await repo.reservarCierre(o.id, cierre())).toBeNull();
      expect(await repo.registrarCosteo(o.id, { materialsCost: 1, totalCost: 1, unitCost: 1, renglones: [] })).toBeNull();
      expect(await repo.ultimasTerminadasPorProducto([PAN])).toEqual([]);
    });
    expect(await enA(() => repo.buscarPorId(o.id))).toMatchObject({ status: 'draft', materialsCost: 0 });
  });
});
