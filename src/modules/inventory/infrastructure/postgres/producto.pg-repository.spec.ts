import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';

import { ProductoPgRepository } from './producto.pg-repository';
import { TransaccionInventarioPg } from './unidad-pg';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const CAT = '68b0f3c2a1d4e5f6a7b8c9c0';
const SUP = '68b0f3c2a1d4e5f6a7b8c9c1';
const INEXISTENTE = '68b0f3c2a1d4e5f6a7b8c9ff';

describe('ProductoPgRepository', () => {
  let base: BasePrueba;
  let repo: ProductoPgRepository;
  let transaccion: TransaccionInventarioPg;
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const enA = <T>(fn: () => Promise<T>) => en(A, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ProductoPgRepository(base.servicio);
    transaccion = new TransaccionInventarioPg(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('crear normaliza el SKU (mayúsculas, sin espacios), aplica defaults y entrega id string con _id', async () => {
    const p = await enA(() => repo.crear({ sku: ' abc-1 ', name: ' Harina ', categoryId: CAT, supplierId: SUP }));
    expect(p).toMatchObject({
      sku: 'ABC-1',
      name: 'Harina',
      itemType: 'product',
      isPackaging: false,
      unit: 'und',
      perishable: false,
      trackLots: false,
      minStock: 0,
      cost: 0,
      active: true,
      categoryId: CAT,
      supplierId: SUP,
    });
    expect(p._id).toBe(p.id);
    expect(p).not.toHaveProperty('businessId');
    expect(p).not.toHaveProperty('brand');
  });

  it('guarda cantidades fraccionarias y variantes tal cual', async () => {
    const p = await enA(() =>
      repo.crear({
        sku: 'V1',
        name: 'Camisa',
        weight: 0.125,
        purchaseFactor: 25000,
        cost: 1234.5678,
        variantAttrs: { Talla: 'M' },
        variantAxes: [{ name: 'Talla', values: ['S', 'M'] }],
        expiresAt: new Date('2026-06-01T00:00:00Z'),
      }),
    );
    const leida = await enA(() => repo.buscarPorId(p.id));
    expect(leida).toMatchObject({ weight: 0.125, purchaseFactor: 25000, cost: 1234.5678 });
    expect(leida?.variantAttrs).toEqual({ Talla: 'M' });
    expect(leida?.variantAxes).toEqual([{ name: 'Talla', values: ['S', 'M'] }]);
    expect(leida?.expiresAt).toEqual(new Date('2026-06-01T00:00:00Z'));
  });

  it('el SKU es único por empresa, pero otra empresa puede repetirlo', async () => {
    await enA(() => repo.crear({ sku: 'X1', name: 'Uno' }));
    await expect(enA(() => repo.crear({ sku: 'x1', name: 'Dos' }))).rejects.toThrow();
    await expect(en(B, () => repo.crear({ sku: 'X1', name: 'Uno' }))).resolves.toMatchObject({ sku: 'X1' });
  });

  it('listar: por nombre, oculta inactivos y filtra por empaque (sin la marca cuenta como no empaque)', async () => {
    await enA(async () => {
      await repo.crear({ sku: 'A', name: 'Zeta' });
      await repo.crear({ sku: 'B', name: 'Alfa', isPackaging: true });
      await repo.crear({ sku: 'C', name: 'Mono', active: false });
      expect((await repo.listar({ incluirInactivos: false })).map((p) => p.name)).toEqual(['Alfa', 'Zeta']);
      expect((await repo.listar({ incluirInactivos: true })).map((p) => p.name)).toEqual(['Alfa', 'Mono', 'Zeta']);
      expect((await repo.listar({ incluirInactivos: true, esEmpaque: true })).map((p) => p.sku)).toEqual(['B']);
      expect((await repo.listar({ incluirInactivos: true, esEmpaque: false })).map((p) => p.sku)).toEqual(['C', 'A']);
    });
  });

  it('buscarPorId / buscarPorIds: un id inválido es null o se ignora', async () => {
    await enA(async () => {
      const p = await repo.crear({ sku: 'A', name: 'Uno' });
      expect(await repo.buscarPorId('xx')).toBeNull();
      expect(await repo.buscarPorId(INEXISTENTE)).toBeNull();
      expect((await repo.buscarPorId(p.id))?.sku).toBe('A');
      expect(await repo.buscarPorIds(['xx'])).toEqual([]);
      expect((await repo.buscarPorIds([p.id, 'xx', INEXISTENTE])).map((x) => x.id)).toEqual([p.id]);
    });
  });

  it('SKU en lote: buscarPorSkus, buscarPorSku, buscarChoqueDeSku y contarSkuAjenos', async () => {
    await enA(async () => {
      const a = await repo.crear({ sku: 'PL-CAF-01', name: 'Café' });
      await repo.crear({ sku: 'B', name: 'Pan' });
      await repo.crear({ sku: 'PL-XYZ-01', name: 'Mano' });
      expect((await repo.buscarPorSkus(['PL-CAF-01', 'B'])).map((p) => p.sku).sort()).toEqual(['B', 'PL-CAF-01']);
      expect(await repo.buscarPorSkus([])).toEqual([]);
      expect((await repo.buscarPorSku('B'))?.name).toBe('Pan');
      expect(await repo.buscarPorSku('NO')).toBeNull();
      expect((await repo.buscarChoqueDeSku(['B', 'NO']))?.sku).toBe('B');
      expect(await repo.buscarChoqueDeSku(['PL-CAF-01'], a.id)).toBeNull();
      expect(await repo.contarSkuAjenos(/^PL-(CAF|PAN)-\d{2}$/)).toBe(2);
      expect(await repo.contarSkuAjenos(/^PL-/)).toBe(1);
    });
  });

  it('listarActivasNoFusionadas excluye la ficha, las inactivas y las fusionadas', async () => {
    await enA(async () => {
      const a = await repo.crear({ sku: 'A', name: 'Uno' });
      const b = await repo.crear({ sku: 'B', name: 'Dos' });
      const c = await repo.crear({ sku: 'C', name: 'Tres' });
      await repo.crear({ sku: 'D', name: 'Cuatro', active: false });
      await repo.marcarFusionado(c.id, a.id);
      expect((await repo.listarActivasNoFusionadas(a.id)).map((p) => p.id)).toEqual([b.id]);
    });
  });

  it('actualizar: aplica lo dado, undefined quita el campo, y un id inválido o inexistente es null', async () => {
    await enA(async () => {
      const p = await repo.crear({ sku: 'A', name: 'Uno', imageUrl: 'http://x', categoryId: CAT, cost: 5 });
      const r = await repo.actualizar(p.id, { name: ' Nuevo ', imageUrl: undefined, categoryId: undefined, cost: undefined });
      expect(r).toMatchObject({ name: 'Nuevo', cost: 0 });
      expect(r).not.toHaveProperty('imageUrl');
      expect(r).not.toHaveProperty('categoryId');
      expect((await repo.actualizar(p.id, {}))?.name).toBe('Nuevo');
      expect(await repo.actualizar('xx', {})).toBeNull();
      expect(await repo.actualizar(INEXISTENTE, { name: 'X' })).toBeNull();
    });
  });

  it('contarConCategoria, marcarComoEmpaque y fijarCampos', async () => {
    await enA(async () => {
      const a = await repo.crear({ sku: 'A', name: 'Uno', categoryId: CAT });
      const b = await repo.crear({ sku: 'B', name: 'Dos', categoryId: CAT, isPackaging: true });
      await repo.crear({ sku: 'C', name: 'Tres' });
      expect(await repo.contarConCategoria(CAT)).toBe(2);
      expect(await repo.marcarComoEmpaque([a.id, b.id])).toBe(1);
      expect(await repo.marcarComoEmpaque([a.id, b.id])).toBe(0);
      await repo.fijarCampos(a.id, { barcode: ' 770 ', active: false });
      expect(await repo.buscarPorId(a.id)).toMatchObject({ barcode: '770', active: false });
    });
  });

  it('marcarFusionado deja la ficha inactiva y apuntando al destino; eliminar la borra', async () => {
    await enA(async () => {
      const a = await repo.crear({ sku: 'A', name: 'Uno' });
      const b = await repo.crear({ sku: 'B', name: 'Dos' });
      await repo.marcarFusionado(a.id, b.id);
      const f = await repo.buscarPorId(a.id);
      expect(f).toMatchObject({ active: false, mergedInto: b.id });
      expect(f?.mergedAt).toBeInstanceOf(Date);
      await repo.eliminar(a.id);
      expect(await repo.buscarPorId(a.id)).toBeNull();
    });
  });

  it('la unidad de trabajo revierte las escrituras del bloque si falla', async () => {
    await enA(async () => {
      const a = await repo.crear({ sku: 'A', name: 'Uno' });
      await expect(
        transaccion.ejecutar(async (u) => {
          await repo.actualizar(a.id, { name: 'Cambiado' }, u);
          await repo.eliminar(a.id, u);
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect((await repo.buscarPorId(a.id))?.name).toBe('Uno');
    });
  });

  it('aislamiento: la empresa B no ve ni modifica los productos de A', async () => {
    const p = await enA(() => repo.crear({ sku: 'A', name: 'Uno' }));
    await en(B, async () => {
      expect(await repo.listar({ incluirInactivos: true })).toEqual([]);
      expect(await repo.buscarPorId(p.id)).toBeNull();
      expect(await repo.buscarPorSku('A')).toBeNull();
      expect(await repo.actualizar(p.id, { name: 'Hack' })).toBeNull();
      await repo.fijarCampos(p.id, { name: 'Hack' });
      await repo.eliminar(p.id);
      await repo.marcarFusionado(p.id, p.id);
      expect(await repo.marcarComoEmpaque([p.id])).toBe(0);
      expect(await repo.contarSkuAjenos(/^Z/)).toBe(0);
    });
    expect(await enA(() => repo.buscarPorId(p.id))).toMatchObject({ name: 'Uno', active: true });
  });

  it('un SKU, un nombre o una unidad en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      await expect(repo.crear({ sku: '', name: 'Harina' })).rejects.toBeInstanceOf(Error);
      await expect(repo.crear({ sku: 'ABC-9', name: '' })).rejects.toBeInstanceOf(Error);
      await expect(repo.crear({ sku: 'ABC-9', name: 'Harina', unit: '' })).rejects.toBeInstanceOf(Error);
    });
  });
});
