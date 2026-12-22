import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { productCategories, products } from '../../../inventory/infrastructure/postgres/inventory.schema';
import type { NuevoProductoVendible } from '../../domain/producto-vendible';
import { esDuplicado } from '../../../../shared/db/pg-comun';
import { catalogProductLines } from './catalog.schema';
import { ProductoVendiblePgRepository } from './producto-vendible.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

describe('ProductoVendiblePgRepository', () => {
  let base: BasePrueba;
  let repo: ProductoVendiblePgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new ProductoVendiblePgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nuevo = (sku: string, name = sku, extra: Partial<NuevoProductoVendible> = {}): NuevoProductoVendible => ({ sku, name, ...extra });
  /** Ítem de inventario sembrado saltando RLS. */
  const item = async (empresa: string, o: Partial<typeof products.$inferInsert> = {}) => {
    const id = nuevoId();
    await base.db.insert(products).values({ id, businessId: empresa, sku: `INV-${id.slice(-6)}`, name: 'Ítem', ...o });
    return id;
  };
  const categoria = async (empresa: string, name: string) => {
    const id = nuevoId();
    await base.db.insert(productCategories).values({ id, businessId: empresa, name });
    return id;
  };

  describe('crear', () => {
    it('guarda referencias, receta y empaque, y devuelve todo como cadena con alias _id', async () => {
      const cat = nuevoId();
      const inv = nuevoId();
      const ing = nuevoId();
      const bolsa = nuevoId();
      const r = await enA(() =>
        repo.crear(
          nuevo('x1', 'Galleta', {
            categoryId: cat,
            inventoryProductId: inv,
            recipe: [{ productId: ing, qty: 2 }],
            packaging: [{ productId: bolsa, qty: 1 }],
          }),
        ),
      );
      expect(r).toMatchObject({ sku: 'X1', name: 'Galleta', categoryId: cat, inventoryProductId: inv });
      expect(r.recipe).toEqual([{ productId: ing, qty: 2 }]);
      expect(r.packaging).toEqual([{ productId: bolsa, qty: 1 }]);
      expect(r._id).toBe(r.id);
      expect(r.id).toMatch(/^[0-9a-f]{24}$/);
    });

    it('sin referencias no hay campos vacíos, receta y empaque salen [] y valen los defaults de Mongoose', async () => {
      const r = await enA(() => repo.crear(nuevo('X', 'Y')));
      expect(r).toEqual({
        id: r.id,
        _id: r.id,
        sku: 'X',
        name: 'Y',
        salePrice: 0,
        ivaRate: 19,
        ivaType: 'gravado',
        bolsaPlastica: false,
        sourceType: 'inventory',
        qtyPerUnit: 1,
        recipe: [],
        packaging: [],
        laborCost: 0,
        packagingCost: 0,
        active: true,
        autoFromInventory: false,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      });
    });

    it('el SKU se normaliza a mayúsculas, los textos se recortan y el texto vacío se conserva', async () => {
      const r = await enA(() => repo.crear(nuevo(' ab-1 ', '  Café ', { description: '' })));
      expect(r).toMatchObject({ sku: 'AB-1', name: 'Café', description: '' });
    });

    it('conserva el orden de las líneas, incluso con el mismo ingrediente repetido', async () => {
      const [i1, i2] = [nuevoId(), nuevoId()];
      const r = await enA(() =>
        repo.crear(nuevo('R', 'R', { sourceType: 'recipe', recipe: [{ productId: i2, qty: 1 }, { productId: i1, qty: 3 }, { productId: i2, qty: 5 }] })),
      );
      expect(r.recipe).toEqual([{ productId: i2, qty: 1 }, { productId: i1, qty: 3 }, { productId: i2, qty: 5 }]);
    });

    it('un SKU repetido en la empresa lo rechaza la base (23505); otra empresa sí lo repite', async () => {
      await enA(() => repo.crear(nuevo('DUP')));
      const err = await enA(() => repo.crear(nuevo('dup'))).catch((e: unknown) => e);
      expect(esDuplicado(err)).toBe(true);
      await expect(enB(() => repo.crear(nuevo('DUP')))).resolves.toBeTruthy();
    });
  });

  describe('actualizar', () => {
    it('aplica lo presente, null quita el campo, undefined no toca y las referencias van como cadena', async () => {
      const cat = nuevoId();
      const bolsa = nuevoId();
      const p = await enA(() =>
        repo.crear(nuevo('A', 'A', { description: 'd', categoryId: nuevoId(), inventoryProductId: nuevoId(), imageUrl: 'u' })),
      );
      const r = await enA(() =>
        repo.actualizar(p.id, {
          name: 'B',
          description: null,
          categoryId: cat,
          inventoryProductId: null,
          qtyPerUnit: null,
          imageUrl: '',
          packaging: [{ productId: bolsa, qty: 3 }],
          salePrice: undefined,
        }),
      );
      expect(r!.name).toBe('B');
      expect('description' in r!).toBe(false);
      expect('inventoryProductId' in r!).toBe(false);
      expect('qtyPerUnit' in r!).toBe(false);
      expect(r!.categoryId).toBe(cat);
      expect(r!.imageUrl).toBe('');
      expect(r!.packaging).toEqual([{ productId: bolsa, qty: 3 }]);
      expect(r!.salePrice).toBe(0);
      expect(r!.updatedAt!.getTime()).toBeGreaterThanOrEqual(p.updatedAt!.getTime());
    });

    it('reemplazar la receta no toca el empaque, y vaciarla la deja en []', async () => {
      const [i1, i2, b] = [nuevoId(), nuevoId(), nuevoId()];
      const p = await enA(() => repo.crear(nuevo('R', 'R', { recipe: [{ productId: i1, qty: 1 }], packaging: [{ productId: b, qty: 1 }] })));
      const r = await enA(() => repo.actualizar(p.id, { recipe: [{ productId: i2, qty: 2 }, { productId: i1, qty: 4 }] }));
      expect(r!.recipe).toEqual([{ productId: i2, qty: 2 }, { productId: i1, qty: 4 }]);
      expect(r!.packaging).toEqual([{ productId: b, qty: 1 }]);
      expect((await enA(() => repo.actualizar(p.id, { recipe: [] })))!.recipe).toEqual([]);
    });

    it('sin cambios devuelve el vendible igual; uno inexistente es null; un SKU repetido lo rechaza la base', async () => {
      const p = await enA(() => repo.crear(nuevo('A')));
      await enA(() => repo.crear(nuevo('B')));
      expect(await enA(() => repo.actualizar(p.id, {}))).toEqual(p);
      expect(await enA(() => repo.actualizar(nuevoId(), { name: 'X' }))).toBeNull();
      const err = await enA(() => repo.actualizar(p.id, { sku: 'b' })).catch((e: unknown) => e);
      expect(esDuplicado(err)).toBe(true);
    });

    it('dos actualizaciones a la vez de la receta dejan la de UNA de las dos, sin mezclar ni duplicar líneas', async () => {
      const [i1, i2, i3] = [nuevoId(), nuevoId(), nuevoId()];
      const p = await enA(() => repo.crear(nuevo('C', 'C', { recipe: [{ productId: i1, qty: 1 }] })));
      const r1 = [{ productId: i1, qty: 10 }, { productId: i2, qty: 20 }];
      const r2 = [{ productId: i3, qty: 30 }];
      await Promise.all([
        enA(() => repo.actualizar(p.id, { recipe: r1 })),
        enA(() => repo.actualizar(p.id, { recipe: r2 })),
        enA(() => repo.actualizar(p.id, { recipe: r1 })),
        enA(() => repo.actualizar(p.id, { recipe: r2 })),
      ]);
      const final = (await enA(() => repo.buscarPorId(p.id)))!.recipe;
      expect([JSON.stringify(r1), JSON.stringify(r2)]).toContain(JSON.stringify(final));
    });
  });

  describe('lecturas', () => {
    it('buscarPorId y buscarPorSku (excluyendo el propio id)', async () => {
      await enA(async () => {
        const a = await repo.crear(nuevo('A'));
        const b = await repo.crear(nuevo('B'));
        expect(await repo.buscarPorId(a.id)).toEqual(a);
        expect(await repo.buscarPorSku('A')).toEqual(a);
        expect(await repo.buscarPorSku('A', a.id)).toBeNull();
        expect(await repo.buscarPorSku('A', b.id)).toEqual(a);
        expect(await repo.buscarPorSku('Z')).toBeNull();
      });
    });

    it('un id inválido no consulta', async () => {
      await enA(async () => {
        expect(await repo.buscarPorId('x')).toBeNull();
        expect(await repo.buscarConRefs('x')).toBeNull();
        expect(await repo.actualizar('x', { active: false })).toBeNull();
        await repo.eliminar('x');
        expect(await repo.listarEmpaques(['x'])).toEqual([]);
        expect(await repo.contarPorIds(['x'])).toBe(0);
        expect(await repo.listarPorInventario(['x'])).toEqual([]);
        expect(await repo.buscarAutomaticoDeInventario('x')).toBeNull();
      });
    });

    it('listarConRefs resuelve categoría, ítem, receta y empaque; por nombre; solo activos si se pide', async () => {
      const cat = await categoria(A, 'Galletas');
      const inv = await item(A, { sku: 'INV-1', name: 'Harina', unit: 'kg' });
      const bolsa = await item(A, { sku: 'BOL', name: 'Bolsa', unit: 'und' });
      await enA(async () => {
        await repo.crear(nuevo('Z', 'Zeta', { categoryId: cat, inventoryProductId: inv, recipe: [{ productId: inv, qty: 2 }], packaging: [{ productId: bolsa, qty: 1 }] }));
        await repo.crear(nuevo('A', 'Alfa'));
        await repo.crear(nuevo('I', 'Inactiva', { active: false }));
        const todos = await repo.listarConRefs(true);
        expect(todos.map((p) => p.name)).toEqual(['Alfa', 'Inactiva', 'Zeta']);
        expect((await repo.listarConRefs(false)).map((p) => p.name)).toEqual(['Alfa', 'Zeta']);
        const z = todos[2]!;
        expect(z.categoryId).toEqual({ _id: cat, name: 'Galletas' });
        expect(z.inventoryProductId).toEqual({ _id: inv, name: 'Harina', sku: 'INV-1', unit: 'kg' });
        expect(z.recipe).toEqual([{ productId: { _id: inv, name: 'Harina', sku: 'INV-1', unit: 'kg' }, qty: 2 }]);
        expect(z.packaging).toEqual([{ productId: { _id: bolsa, name: 'Bolsa', sku: 'BOL', unit: 'und' }, qty: 1 }]);
        expect(await repo.buscarConRefs(z.id)).toEqual(z);
        // Sin categoría ni ítem no hay campo.
        expect('categoryId' in todos[0]!).toBe(false);
        expect('inventoryProductId' in todos[0]!).toBe(false);
      });
    });

    it('una referencia que ya no existe sale null, como el populate de Mongo', async () => {
      const [cat, inv, ing] = [nuevoId(), nuevoId(), nuevoId()];
      const p = await enA(() => repo.crear(nuevo('H', 'Huérfano', { categoryId: cat, inventoryProductId: inv, recipe: [{ productId: ing, qty: 1 }] })));
      const r = await enA(() => repo.buscarConRefs(p.id));
      expect(r).toMatchObject({ categoryId: null, inventoryProductId: null, recipe: [{ productId: null, qty: 1 }] });
    });

    it('con referencias, otra empresa no resuelve lo de A (el ítem de B no existe para A)', async () => {
      const deB = await item(B, { name: 'De B' });
      const p = await enA(() => repo.crear(nuevo('H', 'H', { inventoryProductId: deB })));
      expect((await enA(() => repo.buscarConRefs(p.id)))!.inventoryProductId).toBeNull();
    });

    it('listarVendibles trae activos con precio, con la categoría y el ítem (sku, barcode, variantes) resueltos', async () => {
      const cat = await categoria(A, 'Ropa');
      const padre = await item(A, { sku: 'CAM', name: 'Camisa', variantAxes: [{ name: 'Talla', values: ['M', 'L'] }] });
      const hija = await item(A, { sku: 'CAM-M', name: 'Camisa M', barcode: '770', variantOf: padre, variantAttrs: { Talla: 'M' } });
      const huerfana = await item(A, { sku: 'CAM-X', name: 'Camisa X', variantOf: nuevoId() });
      const simple = await item(A, { sku: 'S', name: 'Simple' });
      await enA(async () => {
        await repo.crear(nuevo('V1', 'Beta', { salePrice: 1000, categoryId: cat, inventoryProductId: hija, recipe: [{ productId: simple, qty: 2 }] }));
        await repo.crear(nuevo('V2', 'Alfa', { salePrice: 500, inventoryProductId: simple }));
        await repo.crear(nuevo('V3', 'Gratis', { salePrice: 0 }));
        await repo.crear(nuevo('V4', 'Apagado', { salePrice: 900, active: false }));
        await repo.crear(nuevo('V5', 'Huérfana', { salePrice: 100, inventoryProductId: huerfana }));
        const r = await repo.listarVendibles();
        expect(r.map((p) => p.name)).toEqual(['Alfa', 'Beta', 'Huérfana']);
        expect(r[0]!.inventoryProductId).toEqual({ _id: simple, sku: 'S' });
        expect('categoryId' in r[0]!).toBe(false);
        expect(r[1]!.categoryId).toEqual({ _id: cat, name: 'Ropa' });
        expect(r[1]!.inventoryProductId).toEqual({
          _id: hija,
          sku: 'CAM-M',
          barcode: '770',
          variantAttrs: { Talla: 'M' },
          variantOf: { _id: padre, name: 'Camisa', sku: 'CAM', variantAxes: [{ name: 'Talla', values: ['M', 'L'] }] },
        });
        // Las líneas de receta no se resuelven aquí: ids como cadena.
        expect(r[1]!.recipe).toEqual([{ productId: simple, qty: 2 }]);
        expect((r[2]!.inventoryProductId as { variantOf: unknown }).variantOf).toBeNull();
      });
    });

    it('listarActivosResumen: solo id, nombre y precio de los activos, por nombre', async () => {
      await enA(async () => {
        const b = await repo.crear(nuevo('B', 'Beta', { salePrice: 20 }));
        const a = await repo.crear(nuevo('A', 'Alfa', { salePrice: 10 }));
        await repo.crear(nuevo('C', 'Inactivo', { active: false }));
        expect(await repo.listarActivosResumen()).toEqual([
          { id: a.id, name: 'Alfa', salePrice: 10 },
          { id: b.id, name: 'Beta', salePrice: 20 },
        ]);
      });
    });

    it('contarPorIds cuenta los existentes (ids inválidos se ignoran)', async () => {
      await enA(async () => {
        const a = await repo.crear(nuevo('A'));
        const b = await repo.crear(nuevo('B'));
        expect(await repo.contarPorIds([a.id, b.id, nuevoId(), 'x'])).toBe(2);
        expect(await repo.contarPorIds([])).toBe(0);
      });
    });

    it('contarPorSku y contarSkuAjenos filtran por el patrón', async () => {
      await enA(async () => {
        for (const s of ['PL-REST-01', 'PL-REST-02', 'PL-REST-X', 'OTRO-01']) await repo.crear(nuevo(s));
        const patron = /^PL-REST-\d{2}$/;
        expect(await repo.contarPorSku(patron)).toBe(2);
        expect(await repo.contarSkuAjenos(patron)).toBe(2);
        expect(await repo.contarPorSku(/^pl-rest/i)).toBe(3);
      });
    });

    it('empaques: solo el empaque, con el ítem resuelto; listarConEmpaque solo a quienes lo declaran', async () => {
      const bolsa = await item(A, { sku: 'BOL', name: 'Bolsa', unit: 'und' });
      await enA(async () => {
        const con = await repo.crear(nuevo('C', 'Con', { packaging: [{ productId: bolsa, qty: 1 }], recipe: [{ productId: bolsa, qty: 9 }] }));
        const sin = await repo.crear(nuevo('S', 'Sin'));
        expect(await repo.listarEmpaques([con.id, sin.id, 'x'])).toEqual([
          { id: con.id, _id: con.id, packaging: [{ productId: { _id: bolsa, name: 'Bolsa', sku: 'BOL', unit: 'und' }, qty: 1 }] },
          { id: sin.id, _id: sin.id, packaging: [] },
        ]);
        expect(await repo.listarConEmpaque()).toEqual([
          { id: con.id, _id: con.id, packaging: [{ productId: bolsa, qty: 1 }] },
        ]);
      });
    });
  });

  describe('vendibles de inventario', () => {
    it('listarPorInventario trae los de fuente inventario que usan esos ítems', async () => {
      const [i1, i2, i3] = [nuevoId(), nuevoId(), nuevoId()];
      await enA(async () => {
        const a = await repo.crear(nuevo('A', 'A', { inventoryProductId: i1 }));
        const b = await repo.crear(nuevo('B', 'B', { inventoryProductId: i2 }));
        await repo.crear(nuevo('C', 'C', { inventoryProductId: i3 }));
        await repo.crear(nuevo('D', 'D', { sourceType: 'recipe', inventoryProductId: i1 }));
        expect((await repo.listarPorInventario([i1, i2])).map((p) => p.id)).toEqual([a.id, b.id]);
        expect(await repo.listarPorInventario([])).toEqual([]);
      });
    });

    it('buscarAutomaticoDeInventario y buscarManualDeInventarioOSku distinguen lo automático de lo manual', async () => {
      const inv = nuevoId();
      await enA(async () => {
        const auto = await repo.crear(nuevo('AUTO', 'Auto', { inventoryProductId: inv, autoFromInventory: true }));
        const manual = await repo.crear(nuevo('MAN', 'Manual', { inventoryProductId: inv }));
        const porSku = await repo.crear(nuevo('SKU-X', 'PorSku'));
        expect((await repo.buscarAutomaticoDeInventario(inv))!.id).toBe(auto.id);
        expect(await repo.buscarAutomaticoDeInventario(nuevoId())).toBeNull();
        expect((await repo.buscarManualDeInventarioOSku(inv, 'NO-EXISTE'))!.id).toBe(manual.id);
        expect((await repo.buscarManualDeInventarioOSku(nuevoId(), 'SKU-X'))!.id).toBe(porSku.id);
        expect(await repo.buscarManualDeInventarioOSku(nuevoId(), 'AUTO')).toBeNull();
      });
    });

    it('eliminarAutomaticosDeInventario borra los automáticos de ese ítem y sus líneas, y deja los demás', async () => {
      const inv = nuevoId();
      const ing = nuevoId();
      await enA(async () => {
        const auto = await repo.crear(nuevo('AUTO', 'Auto', { inventoryProductId: inv, autoFromInventory: true, recipe: [{ productId: ing, qty: 1 }] }));
        const manual = await repo.crear(nuevo('MAN', 'Manual', { inventoryProductId: inv, recipe: [{ productId: ing, qty: 2 }] }));
        const otro = await repo.crear(nuevo('OTRO', 'Otro', { inventoryProductId: nuevoId(), autoFromInventory: true }));
        await repo.eliminarAutomaticosDeInventario(inv);
        expect(await repo.buscarPorId(auto.id)).toBeNull();
        expect(await repo.buscarPorId(manual.id)).not.toBeNull();
        expect(await repo.buscarPorId(otro.id)).not.toBeNull();
        const lineas = await base.db.select().from(catalogProductLines);
        expect(lineas.map((l) => l.catalogProductId)).toEqual([manual.id]);
        await repo.eliminarAutomaticosDeInventario(nuevoId());
      });
    });

    it('eliminar borra el vendible y sus líneas; no toca los demás', async () => {
      await enA(async () => {
        const a = await repo.crear(nuevo('A', 'A', { recipe: [{ productId: nuevoId(), qty: 1 }], packaging: [{ productId: nuevoId(), qty: 1 }] }));
        const b = await repo.crear(nuevo('B', 'B', { recipe: [{ productId: nuevoId(), qty: 1 }] }));
        await repo.eliminar(a.id);
        expect(await repo.buscarPorId(a.id)).toBeNull();
        expect((await repo.buscarPorId(b.id))!.recipe).toHaveLength(1);
        expect(await base.db.select().from(catalogProductLines)).toHaveLength(1);
        await repo.eliminar(nuevoId());
      });
    });
  });

  it('con el mismo nombre desempata por orden de creación', async () => {
    await enA(async () => {
      const a = await repo.crear(nuevo('A1', 'Igual', { salePrice: 1 }));
      const b = await repo.crear(nuevo('A2', 'Igual', { salePrice: 1 }));
      const c = await repo.crear(nuevo('A3', 'Igual', { salePrice: 1 }));
      expect((await repo.listarConRefs(true)).map((p) => p.id)).toEqual([a.id, b.id, c.id]);
      expect((await repo.listarVendibles()).map((p) => p.id)).toEqual([a.id, b.id, c.id]);
      expect((await repo.listarActivosResumen()).map((p) => p.id)).toEqual([a.id, b.id, c.id]);
    });
  });

  it('aislamiento: la empresa B no ve, modifica ni borra los vendibles de A, ni los cuenta', async () => {
    const ing = nuevoId();
    const inv = nuevoId();
    const p = await enA(() => repo.crear(nuevo('AA', 'De A', { salePrice: 10, inventoryProductId: inv, autoFromInventory: true, recipe: [{ productId: ing, qty: 1 }], packaging: [{ productId: ing, qty: 1 }] })));
    await enB(() => repo.crear(nuevo('BB', 'De B', { salePrice: 10 })));
    await enB(async () => {
      expect((await repo.listarConRefs(true)).map((x) => x.name)).toEqual(['De B']);
      expect((await repo.listarVendibles()).map((x) => x.name)).toEqual(['De B']);
      expect(await repo.listarActivosResumen()).toHaveLength(1);
      expect(await repo.buscarPorId(p.id)).toBeNull();
      expect(await repo.buscarConRefs(p.id)).toBeNull();
      expect(await repo.buscarPorSku('AA')).toBeNull();
      expect(await repo.contarPorIds([p.id])).toBe(0);
      expect(await repo.contarPorSku(/^AA$/)).toBe(0);
      expect(await repo.contarSkuAjenos(/^BB$/)).toBe(0);
      expect(await repo.listarEmpaques([p.id])).toEqual([]);
      expect(await repo.listarConEmpaque()).toEqual([]);
      expect(await repo.listarPorInventario([inv])).toEqual([]);
      expect(await repo.buscarAutomaticoDeInventario(inv)).toBeNull();
      expect(await repo.actualizar(p.id, { name: 'Robado', recipe: [] })).toBeNull();
      await repo.eliminar(p.id);
      await repo.eliminarAutomaticosDeInventario(inv);
    });
    const intacto = await enA(() => repo.buscarPorId(p.id));
    expect(intacto!.name).toBe('De A');
    expect(intacto!.recipe).toHaveLength(1);
  });
});
