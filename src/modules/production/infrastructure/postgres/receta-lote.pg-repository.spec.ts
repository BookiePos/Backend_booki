import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { products } from '../../../inventory/infrastructure/postgres/inventory.schema';
import type { NuevaRecetaLote, ProductoRef } from '../../domain/produccion';
import { RecetaLotePgRepository } from './receta-lote.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('RecetaLotePgRepository', () => {
  let base: BasePrueba;
  let repo: RecetaLotePgRepository;
  const pan = nuevoId();
  const harina = nuevoId();

  beforeAll(async () => {
    base = await basePrueba();
    repo = new RecetaLotePgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const sembrar = async () => {
    await base.db.insert(products).values([
      { id: pan, businessId: A, sku: 'PAN', name: 'Pan', unit: 'und', itemType: 'product', cost: 983 },
      { id: harina, businessId: A, sku: 'HAR', name: 'Harina', unit: 'kg', itemType: 'ingredient', perishable: true, cost: 3120, active: false },
    ]);
  };

  const nueva = (extra: Partial<NuevaRecetaLote> = {}): NuevaRecetaLote => ({
    productId: pan,
    name: 'Pan',
    outputQty: 120,
    lines: [{ productId: harina, qty: 25, note: 'tamizada' }],
    extraCost: 30_000,
    packagingCost: 0,
    active: true,
    ...extra,
  });

  it('crear devuelve el terminado y cada insumo como cadenas, con _id alias', async () => {
    const r = await enA(() => repo.crear(nueva()));
    expect(r.id).toMatch(/^[0-9a-f]{24}$/);
    expect(r._id).toBe(r.id);
    expect(r.productId).toBe(pan);
    expect(r.lines).toEqual([{ productId: harina, qty: 25, note: 'tamizada' }]);
    expect(r).toMatchObject({ name: 'Pan', outputQty: 120, extraCost: 30_000, packagingCost: 0, active: true });
    expect('note' in r).toBe(false);
    expect('businessId' in r).toBe(false);
  });

  it('un terminado tiene una sola receta: la segunda falla (en otra empresa sí)', async () => {
    await enA(() => repo.crear(nueva()));
    await expect(enA(() => repo.crear(nueva({ name: 'Otra' })))).rejects.toThrow();
    await expect(enB(() => repo.crear(nueva()))).resolves.toMatchObject({ productId: pan });
  });

  it('buscarVigentePorProducto solo ve las activas; existeParaProducto ve también las inactivas', async () => {
    await enA(async () => {
      const r = await repo.crear(nueva());
      expect((await repo.buscarVigentePorProducto(pan))!.id).toBe(r.id);
      expect(await repo.existeParaProducto(pan)).toBe(true);
      await repo.actualizar(r.id, { active: false });
      expect(await repo.buscarVigentePorProducto(pan)).toBeNull();
      expect(await repo.existeParaProducto(pan)).toBe(true);
      expect(await repo.existeParaProducto(nuevoId())).toBe(false);
      expect(await repo.existeParaProducto('xx')).toBe(false);
      expect(await repo.buscarVigentePorProducto('xx')).toBeNull();
    });
  });

  it('listarConRefs resuelve terminado e insumos, ordena por nombre y filtra inactivas', async () => {
    await sembrar();
    await enA(async () => {
      const otro = nuevoId();
      await repo.crear(nueva());
      await repo.crear(nueva({ productId: otro, name: 'Almojábana', active: false, lines: [] }));
      const activas = await repo.listarConRefs(false);
      expect(activas).toHaveLength(1);
      const r = activas[0]!;
      expect(r.productId).toEqual({ _id: pan, sku: 'PAN', name: 'Pan', unit: 'und', itemType: 'product', perishable: false, cost: 983, active: true } satisfies ProductoRef);
      expect(r.lines[0]).toEqual({
        productId: { _id: harina, sku: 'HAR', name: 'Harina', unit: 'kg', cost: 3120, active: false },
        qty: 25,
        note: 'tamizada',
      });
      const todas = await repo.listarConRefs(true);
      expect(todas.map((x) => x.name)).toEqual(['Almojábana', 'Pan']);
    });
  });

  it('buscarConRefs resuelve las referencias; buscarPorId no', async () => {
    await sembrar();
    await enA(async () => {
      const r = await repo.crear(nueva());
      expect(((await repo.buscarConRefs(r.id))!.productId as ProductoRef).name).toBe('Pan');
      expect((await repo.buscarPorId(r.id))!.productId).toBe(pan);
      expect(await repo.buscarConRefs('no-es-un-id')).toBeNull();
      expect(await repo.buscarPorId('no-es-un-id')).toBeNull();
      expect(await repo.buscarPorId(nuevoId())).toBeNull();
    });
  });

  it('actualizar reescribe los insumos y deja intacto lo que no viene', async () => {
    await enA(async () => {
      const r = await repo.crear(nueva());
      const nuevoInsumo = nuevoId();
      const a = await repo.actualizar(r.id, { lines: [{ productId: nuevoInsumo, qty: 2 }], extraCost: 5 });
      expect(a).toMatchObject({ name: 'Pan', extraCost: 5, outputQty: 120, active: true });
      expect(a!.lines).toEqual([{ productId: nuevoInsumo, qty: 2 }]);
      expect((await repo.actualizar(r.id, { note: '' }))!.note).toBe('');
      expect((await repo.actualizar(r.id, {}))!.lines).toHaveLength(1);
      expect(await repo.actualizar(nuevoId(), { name: 'x' })).toBeNull();
    });
  });

  it('eliminar borra la receta', async () => {
    await enA(async () => {
      const r = await repo.crear(nueva());
      await repo.eliminar(r.id);
      expect(await repo.buscarPorId(r.id)).toBeNull();
      await expect(repo.eliminar('xx')).resolves.toBeUndefined();
    });
  });

  it('aislamiento: la empresa B no ve ni modifica recetas (ni productos) de A', async () => {
    await sembrar();
    const r = await enA(() => repo.crear(nueva()));
    await enB(async () => {
      expect(await repo.buscarPorId(r.id)).toBeNull();
      expect(await repo.buscarConRefs(r.id)).toBeNull();
      expect(await repo.listarConRefs(true)).toEqual([]);
      expect(await repo.buscarVigentePorProducto(pan)).toBeNull();
      expect(await repo.existeParaProducto(pan)).toBe(false);
      expect(await repo.actualizar(r.id, { name: 'x' })).toBeNull();
      await repo.eliminar(r.id);
    });
    expect((await enA(() => repo.buscarPorId(r.id)))!.name).toBe('Pan');
  });
});
