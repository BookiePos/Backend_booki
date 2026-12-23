import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { catalogProductLines, catalogProducts } from '../../../catalog/infrastructure/postgres/catalog.schema';
import { invoiceScans, supplierItemAliases } from '../../../invoice-scan/infrastructure/postgres/invoice-scan.schema';
import { bomRecipes, productionOrders } from '../../../production/infrastructure/postgres/production.schema';
import { purchaseOrderLines, purchaseOrders } from '../../../purchasing/infrastructure/postgres/purchasing.schema';
import { FusionProductosPgRepository } from './fusion-productos.pg-repository';
import { products } from './inventory.schema';
import { TransaccionInventarioPg } from './unidad-pg';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SRC = '1a1a1a1a1a1a1a1a1a1a1a1a';
const DST = '2b2b2b2b2b2b2b2b2b2b2b2b';
const OTRO = '3c3c3c3c3c3c3c3c3c3c3c3c';
const FIN1 = '4d4d4d4d4d4d4d4d4d4d4d4d';
const SEDE = '5e5e5e5e5e5e5e5e5e5e5e5e';
const SUP1 = '6f6f6f6f6f6f6f6f6f6f6f6f';
const SUP2 = '7070707070707070707070707';
const VIEJA = new Date('2026-01-01T00:00:00Z');

describe('FusionProductosPgRepository', () => {
  let base: BasePrueba;
  let repo: FusionProductosPgRepository;
  let transaccion: TransaccionInventarioPg;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new FusionProductosPgRepository(base.servicio);
    transaccion = new TransaccionInventarioPg(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  let n = 0;
  const id = () => `${String(++n).padStart(24, '0')}`;

  async function producto(pid: string, empresa = A) {
    await base.db.insert(products).values({ id: pid, businessId: empresa, sku: `SKU-${pid.slice(0, 4)}`, name: `P ${pid.slice(0, 4)}` });
  }
  async function vendible(o: { auto?: boolean; inventoryProductId?: string; lineas?: { kind: 'recipe' | 'packaging'; productId: string }[] }, empresa = A) {
    const cid = id();
    await base.db.insert(catalogProducts).values({
      id: cid,
      businessId: empresa,
      sku: `C-${cid}`,
      name: 'Vendible',
      autoFromInventory: o.auto ?? false,
      inventoryProductId: o.inventoryProductId ?? null,
      updatedAt: VIEJA,
    });
    for (const [i, l] of (o.lineas ?? []).entries()) {
      await base.db
        .insert(catalogProductLines)
        .values({ id: id(), businessId: empresa, catalogProductId: cid, kind: l.kind, position: i, productId: l.productId, qty: 1 });
    }
    return cid;
  }
  async function compra(status: string, productIds: string[], empresa = A) {
    const oid = id();
    await base.db.insert(purchaseOrders).values({
      id: oid,
      businessId: empresa,
      number: `OC-${oid}`,
      sedeId: SEDE,
      supplierName: 'Prov',
      status: status as never,
      issueDate: '2026-12-01',
      createdByEmail: 'a@b.co',
      updatedAt: VIEJA,
    });
    for (const [i, p] of productIds.entries()) {
      await base.db.insert(purchaseOrderLines).values({
        id: id(),
        businessId: empresa,
        orderId: oid,
        lineIndex: i,
        productId: p,
        description: 'x',
        qty: 1,
        unitCost: 10,
        subtotal: 10,
      });
    }
    return oid;
  }
  async function orden(status: string, productId: string, lineas: { productId: string; qty: number }[], empresa = A) {
    const oid = id();
    await base.db.insert(productionOrders).values({
      id: oid,
      businessId: empresa,
      number: `OP-${oid}`,
      sedeId: SEDE,
      status: status as never,
      date: '2026-12-01',
      productId,
      productName: 'Terminado',
      unit: 'und',
      plannedQty: 5,
      lines: lineas.map((l) => ({ ...l, description: 'd', unit: 'g', qtyConsumed: 0, unitCost: 1, subtotal: l.qty })) as never,
      createdByEmail: 'a@b.co',
      updatedAt: VIEJA,
    });
    return oid;
  }
  async function factura(status: string, decisiones: { lineIndex: number; productId?: string; target?: string }[], empresa = A) {
    const fid = id();
    await base.db.insert(invoiceScans).values({
      id: fid,
      businessId: empresa,
      status: status as never,
      createdByEmail: 'a@b.co',
      lineDecisions: decisiones.map((d) => ({ target: 'inventory', createProduct: false, inPurchaseUnits: false, ...d })) as never,
      updatedAt: VIEJA,
    });
    return fid;
  }
  async function alias(supplierId: string, rawText: string, productId: string, empresa = A) {
    await base.db.insert(supplierItemAliases).values({ id: id(), businessId: empresa, supplierId, rawText, productId, updatedAt: VIEJA });
  }
  async function receta(productId: string, lineas: { productId: string; qty: number; note?: string }[], empresa = A) {
    const rid = id();
    await base.db.insert(bomRecipes).values({ id: rid, businessId: empresa, productId, name: 'Receta', lines: lineas, updatedAt: VIEJA });
    return rid;
  }

  it('repunta catálogo, recetas, compras, producción, facturas y alias; cuenta lo que cambia y deja lo ya ocurrido', async () => {
    await producto(SRC);
    await producto(DST);
    // Catálogo: uno a mano (cambia), uno automático (no), uno con receta y empaque, uno ajeno.
    const manual = await vendible({ inventoryProductId: SRC });
    const auto = await vendible({ inventoryProductId: SRC, auto: true });
    const conReceta = await vendible({ lineas: [{ kind: 'recipe', productId: SRC }, { kind: 'recipe', productId: SRC }, { kind: 'recipe', productId: OTRO }, { kind: 'packaging', productId: SRC }] });
    const ajeno = await vendible({ lineas: [{ kind: 'recipe', productId: OTRO }] });
    // Recetas de lote: SRC como insumo (conserva orden y demás llaves) y la propia de SRC.
    const bomInsumo = await receta(FIN1, [{ productId: OTRO, qty: 1, note: 'a' }, { productId: SRC, qty: 2, note: 'b' }, { productId: OTRO, qty: 3 }]);
    const bomPropia = await receta(SRC, [{ productId: OTRO, qty: 1 }]);
    // Compras: abierta, parcial con dos renglones (cuenta una vez), recibida (intacta).
    const ocAbierta = await compra('draft', [SRC, OTRO]);
    const ocParcial = await compra('partial', [SRC, SRC]);
    const ocRecibida = await compra('received', [SRC]);
    // Producción: abierta con terminado y renglón (cuenta 2), en curso solo con renglón (1), completada intacta.
    const opAbierta = await orden('draft', SRC, [{ productId: SRC, qty: 4 }, { productId: OTRO, qty: 5 }]);
    const opEnCurso = await orden('in_progress', OTRO, [{ productId: OTRO, qty: 1 }, { productId: SRC, qty: 2 }]);
    const opCompleta = await orden('completed', SRC, [{ productId: SRC, qty: 1 }]);
    // Facturas: sin aplicar (cambia), aplicada y descartada (no), sin el producto (no).
    const fvAbierta = await factura('uploaded', [{ lineIndex: 0, productId: SRC }, { lineIndex: 1, productId: OTRO }, { lineIndex: 2, target: 'expense' }]);
    const fvAplicada = await factura('applied', [{ lineIndex: 0, productId: SRC }]);
    const fvDescartada = await factura('discarded', [{ lineIndex: 0, productId: SRC }]);
    const fvSin = await factura('extracted', [{ lineIndex: 0, productId: OTRO }]);
    // Alias: dos de SRC (distintos proveedores) y uno de otro producto.
    await alias(SUP1, 'harina', SRC);
    await alias(SUP2, 'harina trigo', SRC);
    await alias(SUP1, 'sal', OTRO);

    const r = await en(A, () => repo.repuntarReferencias(SRC, DST));
    expect(r).toEqual({
      catalog: 1,
      recipes: 4, // conReceta (receta) + conReceta (empaque) + receta de lote con SRC de insumo + receta propia
      purchaseOrders: 2,
      productionOrders: 3,
      scans: 1,
      aliases: 2,
    });

    // Catálogo.
    const cat = async (cid: string) => (await base.db.select().from(catalogProducts).where(eq(catalogProducts.id, cid)))[0]!;
    expect((await cat(manual)).inventoryProductId).toBe(DST);
    expect((await cat(auto)).inventoryProductId).toBe(SRC);
    expect((await cat(manual)).updatedAt).toEqual(VIEJA); // como una colección cruda: no toca updatedAt
    const lineasCat = (await base.db.select().from(catalogProductLines)).filter((l) => l.catalogProductId === conReceta);
    expect(lineasCat.map((l) => l.productId).sort()).toEqual([DST, DST, DST, OTRO].sort());
    expect((await base.db.select().from(catalogProductLines)).filter((l) => l.catalogProductId === ajeno)[0]!.productId).toBe(OTRO);

    // Recetas de lote: mismo orden, mismas llaves.
    const bom = async (rid: string) => (await base.db.select().from(bomRecipes).where(eq(bomRecipes.id, rid)))[0]!;
    expect((await bom(bomInsumo)).lines).toEqual([{ productId: OTRO, qty: 1, note: 'a' }, { productId: DST, qty: 2, note: 'b' }, { productId: OTRO, qty: 3 }]);
    expect((await bom(bomInsumo)).updatedAt).toEqual(VIEJA);
    expect((await bom(bomPropia)).productId).toBe(DST);
    expect((await bom(bomPropia)).active).toBe(true);

    // Compras.
    const lin = async (oid: string) =>
      (await base.db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, oid))).sort((a, b) => a.lineIndex - b.lineIndex).map((l) => l.productId);
    expect(await lin(ocAbierta)).toEqual([DST, OTRO]);
    expect(await lin(ocParcial)).toEqual([DST, DST]);
    expect(await lin(ocRecibida)).toEqual([SRC]);

    // Producción.
    const op = async (oid: string) => (await base.db.select().from(productionOrders).where(eq(productionOrders.id, oid)))[0]!;
    expect((await op(opAbierta)).productId).toBe(DST);
    expect((await op(opAbierta)).lines.map((l) => l.productId)).toEqual([DST, OTRO]);
    expect((await op(opEnCurso)).productId).toBe(OTRO);
    expect((await op(opEnCurso)).lines.map((l) => l.productId)).toEqual([OTRO, DST]);
    expect((await op(opEnCurso)).lines[1]).toMatchObject({ qty: 2, description: 'd', unit: 'g' });
    expect((await op(opCompleta)).productId).toBe(SRC);
    expect((await op(opCompleta)).lines[0]!.productId).toBe(SRC);

    // Facturas: solo cambia el productId de la decisión; lo demás queda igual.
    const fv = async (fid: string) => (await base.db.select().from(invoiceScans).where(eq(invoiceScans.id, fid)))[0]!;
    expect((await fv(fvAbierta)).lineDecisions).toEqual([
      { lineIndex: 0, productId: DST, target: 'inventory', createProduct: false, inPurchaseUnits: false },
      { lineIndex: 1, productId: OTRO, target: 'inventory', createProduct: false, inPurchaseUnits: false },
      { lineIndex: 2, target: 'expense', createProduct: false, inPurchaseUnits: false },
    ]);
    expect((await fv(fvAplicada)).lineDecisions[0]!.productId).toBe(SRC);
    expect((await fv(fvDescartada)).lineDecisions[0]!.productId).toBe(SRC);
    expect((await fv(fvSin)).lineDecisions[0]!.productId).toBe(OTRO);

    // Alias.
    const als = await base.db.select().from(supplierItemAliases);
    expect(als.filter((a) => a.productId === DST).map((a) => a.rawText).sort()).toEqual(['harina', 'harina trigo']);
    expect(als.find((a) => a.rawText === 'sal')!.productId).toBe(OTRO);
  });

  it('si el que se queda ya tiene receta propia, la del fusionado se desactiva en vez de pisarla', async () => {
    const delOrigen = await receta(SRC, [{ productId: OTRO, qty: 1 }]);
    const delDestino = await receta(DST, [{ productId: OTRO, qty: 9 }]);
    const r = await en(A, () => repo.repuntarReferencias(SRC, DST));
    expect(r.recipes).toBe(1);
    const origen = (await base.db.select().from(bomRecipes).where(eq(bomRecipes.id, delOrigen)))[0]!;
    expect(origen).toMatchObject({ productId: SRC, active: false });
    const destino = (await base.db.select().from(bomRecipes).where(eq(bomRecipes.id, delDestino)))[0]!;
    expect(destino).toMatchObject({ productId: DST, active: true });
  });

  it('sin referencias devuelve ceros', async () => {
    expect(await en(A, () => repo.repuntarReferencias(SRC, DST))).toEqual({
      catalog: 0,
      recipes: 0,
      purchaseOrders: 0,
      productionOrders: 0,
      scans: 0,
      aliases: 0,
    });
  });

  it('va en la transacción de la unidad: si algo falla después, no queda nada a medias', async () => {
    const oc = await compra('draft', [SRC]);
    const op = await orden('draft', SRC, [{ productId: SRC, qty: 1 }]);
    await alias(SUP1, 'harina', SRC);
    await expect(
      en(A, () =>
        transaccion.ejecutar(async (unidad) => {
          const r = await repo.repuntarReferencias(SRC, DST, unidad);
          expect(r).toMatchObject({ purchaseOrders: 1, productionOrders: 2, aliases: 1 });
          throw new Error('falla la fusión');
        }),
      ),
    ).rejects.toThrow('falla la fusión');
    expect((await base.db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, oc)))[0]!.productId).toBe(SRC);
    expect((await base.db.select().from(productionOrders).where(eq(productionOrders.id, op)))[0]!.productId).toBe(SRC);
    expect((await base.db.select().from(supplierItemAliases))[0]!.productId).toBe(SRC);

    // Y con éxito, queda todo.
    await en(A, () => transaccion.ejecutar((unidad) => repo.repuntarReferencias(SRC, DST, unidad)));
    expect((await base.db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, oc)))[0]!.productId).toBe(DST);
    expect((await base.db.select().from(supplierItemAliases))[0]!.productId).toBe(DST);
  });

  it('aislamiento: no toca nada de otra empresa que use los mismos ids', async () => {
    await compra('draft', [SRC], B);
    await orden('draft', SRC, [{ productId: SRC, qty: 1 }], B);
    await factura('uploaded', [{ lineIndex: 0, productId: SRC }], B);
    await alias(SUP1, 'harina', SRC, B);
    await vendible({ inventoryProductId: SRC, lineas: [{ kind: 'recipe', productId: SRC }] }, B);
    await receta(SRC, [{ productId: SRC, qty: 1 }], B);
    const r = await en(A, () => repo.repuntarReferencias(SRC, DST));
    expect(r).toEqual({ catalog: 0, recipes: 0, purchaseOrders: 0, productionOrders: 0, scans: 0, aliases: 0 });
    expect((await base.db.select().from(purchaseOrderLines))[0]!.productId).toBe(SRC);
    expect((await base.db.select().from(productionOrders))[0]!.lines[0]!.productId).toBe(SRC);
    expect((await base.db.select().from(invoiceScans))[0]!.lineDecisions[0]!.productId).toBe(SRC);
    expect((await base.db.select().from(supplierItemAliases))[0]!.productId).toBe(SRC);
    expect((await base.db.select().from(catalogProducts))[0]!.inventoryProductId).toBe(SRC);
    expect((await base.db.select().from(catalogProductLines))[0]!.productId).toBe(SRC);
    expect((await base.db.select().from(bomRecipes))[0]!.productId).toBe(SRC);
  });
});
