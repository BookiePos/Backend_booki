import { and, eq } from 'drizzle-orm';
import { mongo } from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { levantarMongod } from '../../integracion/mongo-real';
import { ListaPreciosPgRepository } from '../../modules/catalog/infrastructure/postgres/lista-precios.pg-repository';
import { ProductoVendiblePgRepository } from '../../modules/catalog/infrastructure/postgres/producto-vendible.pg-repository';
import { ClientePgRepository } from '../../modules/customers/infrastructure/postgres/cliente.pg-repository';
import { CuentaCobrarPgRepository } from '../../modules/finance/infrastructure/postgres/cuenta-cobrar.pg-repository';
import { CuentaPagarPgRepository } from '../../modules/finance/infrastructure/postgres/cuenta-pagar.pg-repository';
import { OrdenCompraPgRepository } from '../../modules/purchasing/infrastructure/postgres/orden-compra.pg-repository';
import { ContadorPgRepository } from '../../modules/sales/infrastructure/postgres/contador.pg-repository';
import { salesCounters, saleLines, sales } from '../../modules/sales/infrastructure/postgres/sales.schema';
import { VentaPgRepository } from '../../modules/sales/infrastructure/postgres/venta.pg-repository';
import { basePrueba, type BasePrueba } from '../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../shared/tenancy/tenant-context';
import { migrar } from './ejecutar';
import { fuenteDesdeCliente } from './fuente-mongo';
import { hayDiferencias } from './informe';
import { COPIADORES } from './registro';
import type { BdPg, InformeAlcance } from './tipos';

/**
 * Copia Mongo → Postgres de la tanda comercial (finance, sales, catálogo, clientes, proveedores,
 * descuentos, domicilios y compras): un mongod en memoria y un Postgres real en proceso (PGlite).
 * La empresa A está limpia; la B trae lo que NO cabe y debe reportarse con su `_id`.
 */
const { ObjectId } = mongo;
const oid = () => new ObjectId();
const hex = (o: InstanceType<typeof ObjectId>) => o.toHexString();

const A = hex(oid());
const B = hex(oid());
const C = 'cccccccccccccccccccccccc'; // empresa que escribe con los repositorios, para comparar filas
const ahora = new Date('2026-10-14T15:30:00.123Z');
const marcas = { createdAt: ahora, updatedAt: ahora };

const SEDE = oid();
const SEDE_HEX = hex(SEDE);
const PROD = oid();
const INSUMO = oid();
const LOTE = oid();
const CLIENTE = oid();
const CAJA = oid();

const NOMBRES = [
  'finance_categories', 'finance_expenses', 'finance_recurring_expenses', 'finance_payables', 'finance_receivables', 'finance_accounts',
  'finance_movements', 'finance_budgets', 'payment_settlements', 'catalog_products', 'price_lists', 'customers', 'suppliers', 'discounts',
  'delivery_zones', 'sales', 'sale_returns', 'sales_orders', 'platform_settlements', 'saldo_favor_clientes', 'saldo_favor_movimientos',
  'notas_sin_referencia', 'offline_reservations', 'offline_sale_claims', 'offline_conflicts', 'sales_counters', 'purchase_orders', 'purchase_counter',
];
const SOLO_COMERCIAL = COPIADORES.filter((c) => NOMBRES.includes(c.nombre));

/** Quita lo que cambia entre dos escrituras del mismo dato (ids, marcas de tiempo). */
function sinVolatiles(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sinVolatiles);
  if (v instanceof Date || v === null || typeof v !== 'object') return v;
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>)
      .filter(([k]) => !['id', '_id', 'createdAt', 'updatedAt', 'at'].includes(k))
      .map(([k, x]) => [k, sinVolatiles(x)]),
  );
}

// ── Documentos de dominio (referencias como texto) y su versión de Mongo (ObjectId mezclados) ──
const ventaDominio = (numero: string, extra: Record<string, unknown> = {}) => ({
  saleNumber: numero,
  sedeId: SEDE_HEX,
  cashierId: 'u1',
  cashierEmail: 'caja@a.co',
  cashierName: 'Cajero',
  status: 'completed',
  lines: [
    { productId: hex(PROD), sku: 'CAFE', name: 'Café', unit: 'und', qty: 2.5, unitPrice: 3000.5, lineTotal: 7501.25, discountAmount: 0, ivaRate: 0, taxKind: 'inc', taxRate: 8, taxBase: 6945.6, taxAmount: 555.65, consumedLots: [] },
    { productId: hex(PROD), sku: 'CAFE2', name: 'Café 2', unit: 'und', qty: 1, unitPrice: 1000, lineTotal: 1000, discountAmount: 100, discountName: 'Promo', ivaRate: 19, taxKind: 'iva', taxRate: 19, taxBase: 840, taxAmount: 160, bagTaxUnit: 66, bagTax: 66, consumedLots: [] },
  ],
  components: [
    { productId: hex(INSUMO), sku: 'GRANO', name: 'Grano', unit: 'g', qty: 40, cost: 800.75, consumedLots: [{ lotId: hex(LOTE), qty: 25, unitCost: 20 }, { lotId: hex(LOTE), qty: 15, unitCost: 21 }] },
  ],
  packaging: [{ productId: hex(INSUMO), qty: 1 }],
  packagingExplicit: true,
  subtotal: 8501.25,
  discount: { type: 'percent', value: 10, amount: 100 },
  discountTotal: 100,
  taxableBase: 7785.6,
  taxTotal: 715.65,
  total: 8501.25,
  bagTaxTotal: 66,
  tip: 500,
  orderType: 'domicilio',
  deliveryFee: 3000,
  deliveryTaxKind: 'iva',
  deliveryTaxRate: 19,
  deliveryTaxBase: 2521,
  deliveryTax: 479,
  delivery: { address: 'Cra 1 # 2-3', customerName: 'Ana', status: 'entregado', dispatchedAt: new Date('2026-10-14T16:00:00.000Z') },
  payment: { method: 'cash', received: 10000, change: 1498.75 },
  payments: [{ method: 'cash', amount: 5000 }, { method: 'card', amount: 3501.25, franchise: 'visa' }],
  customer: { name: 'Ana', docNumber: '123' },
  customerId: hex(CLIENTE),
  cajaSessionId: hex(CAJA),
  offlineId: 'uuid-venta-1',
  soldAt: new Date('2026-10-14T15:00:00.000Z'),
  offlineOverride: {
    byUserId: 'u9',
    byEmail: 'jefe@a.co',
    at: ahora,
    faltantes: [
      { productId: hex(INSUMO), qty: 3, unitCost: 10, cost: 30, status: 'pendiente' },
      { productId: hex(INSUMO), qty: 1, unitCost: 10, cost: 10, status: 'regularizado', realCost: 12, regularizadoAt: ahora, regularizadoPor: 'u9' },
    ],
  },
  platform: { code: 'rappi', externalId: 'R-1', orderedAt: '2026-10-14T14:00:00Z', accountingDate: '2026-10-14', commissionEstimate: 850.5 },
  documentoFiscal: { solicitado: 'factura', estado: 'emitido', documentoId: 'd1', tipo: 'invoice', fullNumber: 'SETP1', cude: 'abc', qrUrl: 'http://q', dianStatus: 'accepted' },
  notaAnulacion: { motivo: 'prueba' },
  ...extra,
});
/** La misma venta como la dejó Mongo: ObjectId en las referencias (algunas), fechas Date, sin campos nulos. */
const ventaMongo = (numero: string, extra: Record<string, unknown> = {}) => {
  const d = ventaDominio(numero) as Record<string, unknown> & {
    lines: Array<Record<string, unknown>>;
    components: Array<Record<string, unknown>>;
    offlineOverride: { faltantes: Array<Record<string, unknown>> } & Record<string, unknown>;
    platform: Record<string, unknown>;
  };
  return {
    _id: oid(),
    ...d,
    sedeId: SEDE,
    customerId: CLIENTE,
    cajaSessionId: hex(CAJA), // mezcla: este queda como cadena
    lines: d.lines.map((l) => ({ ...l, productId: PROD })),
    components: d.components.map((c) => ({ ...c, productId: INSUMO, consumedLots: (c.consumedLots as Array<Record<string, unknown>>).map((l) => ({ ...l, lotId: LOTE })) })),
    offlineOverride: { ...d.offlineOverride, faltantes: d.offlineOverride.faltantes.map((f) => ({ ...f, productId: INSUMO })) },
    packaging: [{ productId: INSUMO, qty: 1 }],
    ...marcas,
    ...extra,
  };
};

const cobrarDominio = {
  sedeId: SEDE_HEX,
  customerId: hex(CLIENTE),
  customerName: 'Ana',
  saleId: undefined,
  issueDate: '2026-09-01',
  dueDate: '2026-10-10',
  amount: 500_000.5,
  paidAmount: 200_000.25,
  status: 'partial',
  note: 'fiado',
  payments: [
    { date: '2026-09-15', amount: 100_000.25, method: 'cash', userEmail: 'a@a.co' },
    { date: '2026-09-20', amount: 100_000, userEmail: 'a@a.co', note: 'resto' },
  ],
  ajustes: [{ date: '2026-09-25', amount: 3000, returnId: 'dev-1', motivo: 'devolución', userEmail: 'a@a.co' }],
  createdByEmail: 'a@a.co',
};

const productoDominio = {
  sku: 'COMBO1',
  name: 'Combo',
  salePrice: 12_000.5,
  ivaRate: 19,
  ivaType: 'gravado',
  sourceType: 'recipe',
  qtyPerUnit: 1,
  laborCost: 500,
  packagingCost: 120.5,
  recipe: [{ productId: hex(PROD), qty: 2 }, { productId: hex(INSUMO), qty: 0.5 }],
  packaging: [{ productId: hex(INSUMO), qty: 1 }],
  active: true,
  autoFromInventory: false,
};

const ordenCompraDominio = {
  number: 'OC-000006',
  sedeId: SEDE_HEX,
  supplierId: hex(oid()),
  supplierName: 'Proveedor SA',
  status: 'partial',
  issueDate: '2026-10-01',
  expectedDate: '2026-10-08',
  subtotal: 100_000.5,
  taxAmount: 19_000.1,
  total: 119_000.6,
  note: 'urgente',
  createdByEmail: 'a@a.co',
  lines: [
    { productId: hex(PROD), description: 'Café en grano', qty: 10, qtyReceived: 4, unitCost: 8000.05, inPurchaseUnits: true, purchaseUnit: 'bulto', purchaseFactor: 5, taxCode: 'IVA19', subtotal: 80_000.5, taxAmount: 15_200.1 },
    { description: 'Servicio', qty: 1, unitCost: 20_000, subtotal: 20_000, taxAmount: 3800 },
  ],
};

describe('migración Mongo → Postgres: tanda comercial (finance, sales, catálogo, terceros, compras)', () => {
  let mongod: MongoMemoryServer;
  let cliente: mongo.MongoClient;
  let base: BasePrueba;
  let bd: BdPg;
  let fuente: ReturnType<typeof fuenteDesdeCliente>;
  let informes: InformeAlcance[];
  const mongoDe = (id: string) => cliente.db(dbNameForBusiness(id));
  const en = <T>(empresa: string, fn: () => Promise<T>) => TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const correr = (aplicar: boolean) => migrar(bd, fuente, { control: false, empresas: 'todas' }, { aplicar, aceptarDiferencias: true, sobreExistente: true, copiadores: SOLO_COMERCIAL });
  const de = (inf: InformeAlcance[], alcance: string) => inf.find((i) => i.alcance === alcance)!;
  const contar = async (tabla: string, empresa?: string): Promise<number> =>
    (await base.pg.query<{ n: number }>(`select count(*)::int as n from app.${tabla}${empresa ? ` where business_id = '${empresa}'` : ''}`)).rows[0]!.n;

  const COBRAR = oid();
  const PAGAR = oid();
  const PRODUCTO = oid();
  const LISTA = oid();
  const ORDEN_COMPRA = oid();
  const VENTA_1 = oid();
  const VENTA_DUP = oid();
  const GASTO_VACIO = oid();
  const COBRAR_NEGATIVA = oid();
  const PAGO_SIN_CORREO = oid();
  const CLIENTE_REPETIDO = oid();
  const VENTA_NEGATIVA = oid();
  const OC_SIN_DESCRIPCION = oid();

  beforeAll(async () => {
    mongod = await levantarMongod();
    cliente = new mongo.MongoClient(mongod.getUri());
    await cliente.connect();
    base = await basePrueba();
    bd = base.db as unknown as BdPg;
    fuente = fuenteDesdeCliente(cliente, 'bookipos_control');

    // Toda empresa real tiene sedes: sin ellas la copia se niega (base equivocada).
    for (const e of [A, B]) await cliente.db(dbNameForBusiness(e)).collection('sedes').insertOne({ _id: oid(), code: 'P01' });
    await cliente.db('bookipos_control').collection('businesses').insertMany([
      { _id: new ObjectId(A), name: 'Empresa A', dbName: dbNameForBusiness(A), ...marcas },
      { _id: new ObjectId(B), name: 'Empresa B', dbName: dbNameForBusiness(B), ...marcas },
    ] as never);

    // ── Empresa A (limpia) ──────────────────────────────────────────────────
    const a = mongoDe(A);
    const cat = oid();
    await a.collection('finance_categories').insertOne({ _id: cat, name: 'Arriendo', kind: 'expense', system: false, active: true, ...marcas });
    await a.collection('finance_expenses').insertMany([
      { _id: oid(), sedeId: SEDE, categoryId: cat, categoryName: 'Arriendo', concept: 'Local', amount: 1_500_000.5, taxAmount: 0, withholdingAmount: 50_000, date: '2026-10-01', status: 'paid', createdByEmail: 'a@a.co', ...marcas },
      { _id: oid(), sedeId: SEDE_HEX, categoryId: cat.toHexString(), categoryName: 'Arriendo', concept: 'Bodega', amount: 300_000, date: '2026-10-02', recurring: true, recurringTemplateId: oid(), recurringPeriod: '2026-10', createdByEmail: 'a@a.co', ...marcas },
    ] as never);
    await a.collection('finance_recurring_expenses').insertOne({ _id: oid(), sedeId: SEDE, categoryId: cat, categoryName: 'Arriendo', concept: 'Local', amount: 1_500_000.5, startDate: '2026-01-01', createdByEmail: 'a@a.co', ...marcas });
    await a.collection('finance_payables').insertOne({
      _id: PAGAR, sedeId: SEDE, supplierName: 'Proveedor SA', issueDate: '2026-09-01', dueDate: '2026-10-01', amount: 900_000.75, paidAmount: 400_000.25, status: 'partial', createdByEmail: 'a@a.co',
      payments: [{ date: '2026-09-10', amount: 150_000.25, method: 'cash', userEmail: 'a@a.co' }, { date: '2026-09-12', amount: 250_000, userEmail: 'a@a.co' }],
      ...marcas,
    });
    await a.collection('finance_receivables').insertOne({ _id: COBRAR, ...cobrarDominio, sedeId: SEDE, customerId: CLIENTE, payments: cobrarDominio.payments, ...marcas, saleId: undefined } as never);
    const cuenta = oid();
    await a.collection('finance_accounts').insertOne({ _id: cuenta, name: 'Bancolombia', type: 'bank', openingBalance: 1_000_000.5, autoMethods: ['card'], lastReconciledBalance: 10.5, lastReconciledAt: ahora, ...marcas });
    await a.collection('finance_movements').insertMany([
      { _id: oid(), accountId: cuenta, date: '2026-10-01', direction: 'in', amount: 500_000.25, concept: 'Venta', sourceType: 'sale', sourceId: 'v1', auto: true, createdByEmail: 'a@a.co', ...marcas },
      { _id: oid(), accountId: cuenta, date: '2026-10-02', direction: 'out', amount: 120_000, concept: 'Pago', createdByEmail: 'a@a.co', ...marcas },
    ] as never);
    await a.collection('finance_budgets').insertOne({
      _id: oid(), name: 'Presupuesto 2026', fiscalYear: 2026, createdByEmail: 'a@a.co',
      lines: [{ categoryId: cat, categoryName: 'Arriendo', kind: 'expense', monthly: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12.5] }, { categoryId: cat, categoryName: 'Otro', kind: 'expense', monthly: Array(12).fill(100) }],
      ...marcas,
    });
    await a.collection('payment_settlements').insertOne({ _id: oid(), sedeId: SEDE, date: '2026-10-01', channel: 'card', franchise: 'visa', key: 'card:visa', expected: 100_000, tickets: 3, statementAmount: 96_000.5, commission: 3000, commissionIva: 570, difference: -3999.5, status: 'difference', createdByEmail: 'a@a.co', ...marcas });

    // Catálogo y terceros
    await a.collection('catalog_products').insertOne({
      _id: PRODUCTO, sku: 'COMBO1', name: 'Combo', salePrice: 12_000.5, ivaRate: 19, ivaType: 'gravado', sourceType: 'recipe', laborCost: 500, packagingCost: 120.5, active: true, autoFromInventory: false,
      inventoryProductId: PROD, recipe: [{ productId: PROD, qty: 2 }, { productId: INSUMO.toHexString(), qty: 0.5 }], packaging: [{ productId: INSUMO, qty: 1 }], ...marcas,
    } as never);
    await a.collection('price_lists').insertOne({ _id: LISTA, name: 'Mayoristas', discountPercent: 7.5, items: [{ catalogProductId: PRODUCTO, price: 9000.5, minQty: 10 }, { catalogProductId: PRODUCTO, price: 8000 }], ...marcas });
    await a.collection('customers').insertMany([
      { _id: CLIENTE, name: 'Ana', docNumber: '123', creditLimit: 250_000.5, responsabilidadesFiscales: ['R-99-PN'], priceListId: LISTA, ...marcas }, // docType: default
      { _id: oid(), name: 'Beto', docType: 'NIT', docNumber: '900', ...marcas },
    ] as never);
    await a.collection('suppliers').insertOne({ _id: oid(), name: 'Proveedor SA', docNumber: '800', category: 'café', ...marcas });
    await a.collection('discounts').insertOne({ _id: oid(), sedeId: SEDE, name: '10%', type: 'percent', value: 10, ...marcas });
    await a.collection('delivery_zones').insertOne({ _id: oid(), sedeId: SEDE, name: 'Centro', fee: 3500.5, ...marcas });

    // Ventas (contador ATRASADO: 2 con ventas hasta FV-000003)
    await a.collection('sales').insertMany([
      { ...ventaMongo('FV-000001'), _id: VENTA_1 },
      ventaMongo('FV-000003', { offlineId: 'uuid-venta-3', platform: { code: 'rappi', externalId: 'R-3' }, documentoFiscal: undefined, offlineOverride: undefined, delivery: undefined, payments: undefined }),
      // venta mínima: lo ausente pasa a default o null
      { _id: oid(), saleNumber: 'FVC-000001', sedeId: SEDE, cashierId: 'u1', cashierEmail: 'caja@a.co', subtotal: 1000, total: 1000, payment: { method: 'cash' }, lines: [], ...marcas },
    ] as never);
    await a.collection('sale_returns').insertOne({ _id: oid(), saleId: VENTA_1, saleNumber: 'FV-000001', sedeId: SEDE, lines: [{ productId: PROD, qty: 1, amount: 3000 }], refundMethod: 'cash', refundTotal: 3000.5, refundTax: 478, tipRefund: 100, userId: 'u1', userEmail: 'caja@a.co', estado: 'listo', ...marcas });
    await a.collection('orders').insertOne({ _id: oid(), orderNumber: 'P01-C-000005', sedeId: SEDE, openedById: 'u1', openedByEmail: 'caja@a.co', lines: [{ productId: PROD, qty: 2, unitPrice: 1000 }], saleIds: [VENTA_1, hex(oid())], paymentSeq: 2, ...marcas });
    await a.collection('platform_settlements').insertOne({ _id: oid(), platform: 'rappi', sedeId: SEDE, saleIds: [VENTA_1], gross: 10_000, received: 8000.5, commission: 1500, date: '2026-10-14', ...marcas });
    await a.collection('saldo_favor_clientes').insertOne({ _id: oid(), customerId: CLIENTE, saldo: 4500.5, aplicados: ['m1'], ...marcas });
    await a.collection('saldo_favor_movimientos').insertOne({ _id: oid(), customerId: CLIENTE, tipo: 'abono', amount: 4500.5, sourceType: 'devolucion', sourceId: 'dev-1', fecha: '2026-10-14', ...marcas });
    await a.collection('notas_sin_referencia').insertOne({
      _id: oid(), sedeId: SEDE, customerId: CLIENTE, docNumber: 'NC-1', concepto: 'ajuste', desde: '2026-10-01', hasta: '2026-10-10', amount: 1190, iva: 190, refundMethod: 'cash', reason: 'prueba', idempotencyKey: 'k1', userId: 'u1', userEmail: 'caja@a.co',
      asignaciones: [{ saleId: VENTA_1, productId: 'p1', amount: 1000, tax: 190 }], ...marcas,
    });
    await a.collection('offline_reservations').insertOne({ _id: oid(), sedeId: SEDE, cajaSessionId: CAJA, userId: 'u1', userEmail: 'caja@a.co', deviceId: 'dev1', prefix: 'FVC', from: 1, to: 30, ...marcas });
    await a.collection('offline_sale_claims').insertOne({ _id: 'uuid-venta-1' as never, sedeId: SEDE, saleNumber: 'FVC-000001', reservationId: oid(), userId: 'u1', status: 'done', saleId: VENTA_1, ...marcas });
    await a.collection('offline_conflicts').insertOne({ _id: 'uuid-conf-1' as never, sedeId: SEDE, saleNumber: 'FVC-000002', reason: 'stock', message: 'sin stock', userId: 'u1', payload: { total: 1000, lines: [{ productId: PROD }] }, expectedGrandTotal: 1000, ...marcas });

    // Compras (contador ATRASADO: 5 con OC hasta el 6)
    await a.collection('purchase_orders').insertMany([
      {
        _id: ORDEN_COMPRA, ...ordenCompraDominio, sedeId: SEDE, supplierId: new ObjectId(ordenCompraDominio.supplierId),
        lines: [{ ...ordenCompraDominio.lines[0], productId: PROD }, ordenCompraDominio.lines[1]],
        receipts: [{ _id: oid(), date: '2026-10-05', lines: [{ lineIndex: 0, qty: 4, lotCode: 'L1', expiresAt: '2027-01-01' }], userEmail: 'a@a.co', payableId: PAGAR, at: ahora }],
        ...marcas,
      },
      { _id: oid(), number: 'OC-000001', sedeId: SEDE, supplierName: 'X', issueDate: '2026-09-01', createdByEmail: 'a@a.co', lines: [{ description: 'Algo', qty: 1, unitCost: 10, subtotal: 10 }], ...marcas },
    ] as never);

    // Contadores de `counters`: ventas y compras (los `ledger:` y otros no son de esta tanda)
    await a.collection('counters').insertMany([
      { _id: `sale:${SEDE_HEX}` as never, seq: 2 },
      { _id: `order:${SEDE_HEX}` as never, seq: 9 },
      { _id: `sale-offline:${SEDE_HEX}` as never, seq: 20 },
      { _id: 'idem:llave-1' as never, seq: 1_760_000_000_123 },
      { _id: 'purchase_order' as never, seq: 5 },
      { _id: 'ledger:asiento' as never, seq: 7 },
      { _id: 'production_order' as never, seq: 3 },
    ]);

    // ── Empresa B (con lo que no cabe) ──────────────────────────────────────
    const b = mongoDe(B);
    await b.collection('finance_expenses').insertMany([
      { _id: oid(), sedeId: SEDE, categoryId: cat, categoryName: 'Arriendo', concept: 'Bueno', amount: 100, date: '2026-10-01', createdByEmail: 'a@a.co', ...marcas },
      { _id: GASTO_VACIO, sedeId: SEDE, categoryId: cat, categoryName: 'Arriendo', concept: '', amount: 200, date: '2026-10-01', createdByEmail: 'a@a.co', ...marcas },
    ] as never);
    await b.collection('finance_receivables').insertOne({ _id: COBRAR_NEGATIVA, sedeId: SEDE, customerName: 'X', issueDate: '2026-09-01', dueDate: '2026-10-01', amount: -5, createdByEmail: 'a@a.co', payments: [{ date: '2026-09-02', amount: 1, userEmail: 'a@a.co' }], ...marcas });
    await b.collection('finance_payables').insertOne({ _id: PAGO_SIN_CORREO, sedeId: SEDE, supplierName: 'P', issueDate: '2026-09-01', dueDate: '2026-10-01', amount: 100, createdByEmail: 'a@a.co', payments: [{ date: '2026-09-02', amount: 50 }], ...marcas });
    await b.collection('customers').insertMany([
      { _id: oid(), name: 'Uno', docNumber: '55', ...marcas },
      { _id: CLIENTE_REPETIDO, name: 'Dos', docNumber: '55', ...marcas }, // mismo (tipo, número)
    ]);
    await b.collection('sales').insertMany([
      ventaMongo('FV-000001'),
      { ...ventaMongo('FV-000001'), _id: VENTA_DUP, offlineId: 'otro', platform: undefined }, // mismo número en la sede
      { ...ventaMongo('FV-000002', { offlineId: 'neg', platform: undefined }), _id: VENTA_NEGATIVA, total: -1 },
    ] as never);
    await b.collection('purchase_orders').insertOne({ _id: OC_SIN_DESCRIPCION, number: 'OC-000001', sedeId: SEDE, supplierName: 'X', issueDate: '2026-09-01', createdByEmail: 'a@a.co', lines: [{ qty: 1, unitCost: 10, subtotal: 10 }], ...marcas });
    await b.collection('counters').insertOne({ _id: `sale:${SEDE_HEX}` as never, seq: 10 }); // por delante del mayor

    informes = await correr(true);
  }, 240_000);

  afterAll(async () => {
    await cliente?.close();
    await mongod?.stop();
    await base?.cerrar();
  });

  it('el registro incluye todos los copiadores de la tanda', () => {
    expect(SOLO_COMERCIAL.map((c) => c.nombre).sort()).toEqual([...NOMBRES].sort());
  });

  it('la empresa A cuadra: sin problemas ni diferencias, con las cifras esperadas', () => {
    const inf = de(informes, A);
    expect(inf.fallo).toBeUndefined();
    expect(inf.copias.flatMap((c) => c.problemas)).toEqual([]);
    expect(inf.verificaciones.filter((v) => !v.ok)).toEqual([]);
    const v = (tabla: string, concepto: string) => inf.verificaciones.find((x) => x.tabla === tabla && x.concepto === concepto);
    expect(v('sales', 'suma total')).toMatchObject({ mongo: 18_002.5, pg: 18_002.5 });
    expect(v('sales', 'conteo')).toMatchObject({ mongo: 3, pg: 3 });
    expect(v('sale_lines', 'conteo')).toMatchObject({ mongo: 4, pg: 4 });
    expect(v('sale_lines', 'suma lineTotal')).toMatchObject({ mongo: 17_002.5, pg: 17_002.5 });
    expect(v('sale_components', 'conteo')).toMatchObject({ mongo: 2, pg: 2 });
    expect(v('sales', 'conteo de lotes de componentes')).toMatchObject({ mongo: 4, pg: 4 });
    expect(v('sale_faltantes', 'conteo')).toMatchObject({ mongo: 2, pg: 2 });
    expect(v('sales', 'suma de partes de pago (payments)')).toMatchObject({ mongo: 8501.25, pg: 8501.25 });
    expect(v('finance_receivables', 'suma paidAmount')).toMatchObject({ mongo: 200_000.25, pg: 200_000.25 });
    expect(v('finance_receivable_payments', 'conteo')).toMatchObject({ mongo: 2, pg: 2 });
    expect(v('finance_receivable_adjustments', 'suma amount')).toMatchObject({ mongo: 3000, pg: 3000 });
    expect(v('finance_payable_payments', 'suma amount')).toMatchObject({ mongo: 400_000.25, pg: 400_000.25 });
    expect(v('finance_movements', 'neto de movimientos (entradas − salidas)')).toMatchObject({ mongo: 380_000.25, pg: 380_000.25 });
    expect(v('finance_budgets', 'suma de montos mensuales de las líneas')).toMatchObject({ mongo: 1278.5, pg: 1278.5 });
    expect(v('purchase_orders', 'suma total')).toMatchObject({ mongo: 119_000.6, pg: 119_000.6 });
    expect(v('purchase_order_lines', 'conteo')).toMatchObject({ mongo: 3, pg: 3 });
    expect(v('purchase_order_receipts', 'conteo')).toMatchObject({ mongo: 1, pg: 1 });
    expect(v('catalog_products', 'conteo de recipe')).toMatchObject({ mongo: 2, pg: 2 });
    expect(v('catalog_products', 'conteo de packaging')).toMatchObject({ mongo: 1, pg: 1 });
    expect(v('price_list_items', 'suma price')).toMatchObject({ mongo: 17_000.5, pg: 17_000.5 });
    // Siguientes consecutivos idénticos: venta (greatest(2, 3)+1), cuentas, offline, OC.
    expect(v('sales_counters', 'siguiente consecutivo FV-n (por sede)')).toMatchObject({ mongo: 4, pg: 4 });
    expect(v('sales_counters', 'siguiente consecutivo de cuentas (por sede)')).toMatchObject({ mongo: 10, pg: 10 });
    expect(v('sales_counters', 'siguiente consecutivo offline (por sede)')).toMatchObject({ mongo: 31, pg: 31 });
    expect(v('sales_counters', 'conteo')).toMatchObject({ mongo: 4, pg: 4 });
    expect(v('sales_counters', 'siguiente consecutivo OC-n')).toMatchObject({ mongo: 7, pg: 7 });
  });

  it('los contadores quedan en greatest(Mongo, mayor existente) y los demás grupos de `counters` no se tocan', async () => {
    const filas = await base.db.select().from(salesCounters).where(eq(salesCounters.businessId, A));
    const seq = Object.fromEntries(filas.map((f) => [f.clave, f.seq]));
    expect(seq).toEqual({
      [`sale:${SEDE_HEX}`]: 3, // contador 2, mayor FV-000003
      [`order:${SEDE_HEX}`]: 9, // contador 9, mayor 5
      [`sale-offline:${SEDE_HEX}`]: 30, // contador 20, reserva hasta 30
      'idem:llave-1': 1_760_000_000_123, // bigint: Date.now() cabe
      purchase_order: 6, // contador 5, mayor OC-000006
    });
    // B: contador 10 por delante del mayor copiado: se queda en 10.
    expect((await base.db.select().from(salesCounters).where(eq(salesCounters.businessId, B)))[0]!.seq).toBe(10);
    // Con la misma ruta que usa la app, el siguiente es el que daría Mongo.
    const contador = new ContadorPgRepository(base.servicio);
    expect(await en(B, () => contador.siguiente(`sale:${SEDE_HEX}`))).toBe(11);
  });

  it('lo que no cabe en B se reporta con su _id y motivo, y NO se copia (ni a medias)', async () => {
    const inf = de(informes, B);
    expect(inf.fallo).toBeUndefined();
    const problemas = inf.copias.flatMap((c) => c.problemas);
    const motivo = (id: InstanceType<typeof ObjectId>) => problemas.find((p) => p.id === hex(id))?.motivo ?? '';
    expect(motivo(GASTO_VACIO)).toMatch(/finance_expenses_concept_no_vacio/);
    expect(motivo(COBRAR_NEGATIVA)).toMatch(/finance_receivables_amount_check/);
    expect(motivo(PAGO_SIN_CORREO)).toMatch(/userEmail: campo obligatorio ausente/);
    expect(problemas.some((p) => /customers_business_doc_uq/.test(p.motivo))).toBe(true);
    void CLIENTE_REPETIDO;
    expect(problemas.some((p) => /sales_business_sede_numero_uq/.test(p.motivo))).toBe(true);
    void VENTA_DUP;
    expect(motivo(VENTA_NEGATIVA)).toMatch(/sales_importes_no_negativos/);
    expect(motivo(OC_SIN_DESCRIPCION)).toMatch(/description: campo obligatorio ausente/);
    // Nada a medias: sin cabecera ni hijas de lo rechazado.
    expect(await contar('finance_expenses', B)).toBe(1);
    expect(await contar('finance_receivables', B)).toBe(0);
    expect(await contar('finance_receivable_payments', B)).toBe(0);
    expect(await contar('finance_payables', B)).toBe(0);
    expect(await contar('finance_payable_payments', B)).toBe(0);
    expect(await contar('customers', B)).toBe(1);
    expect(await contar('sales', B)).toBe(1);
    expect(await contar('sale_lines', B)).toBe(2);
    expect(await contar('purchase_orders', B)).toBe(0);
    expect(await contar('purchase_order_lines', B)).toBe(0);
    expect(inf.verificaciones.some((v) => !v.ok)).toBe(true);
    expect(hayDiferencias(informes)).toBe(true);
  });

  it('tenancy: business_id es el de la copia (cada empresa solo ve lo suyo)', async () => {
    const ventasA = await base.servicio.withTenant(A, (tx) => tx.select({ n: sales.saleNumber }).from(sales));
    expect(ventasA.map((v) => v.n).sort()).toEqual(['FV-000001', 'FV-000003', 'FVC-000001']);
    const ventasB = await base.servicio.withTenant(B, (tx) => tx.select({ n: sales.saleNumber }).from(sales));
    expect(ventasB.map((v) => v.n)).toEqual(['FV-000001']);
    expect(await contar('sales', C)).toBe(0);
  });

  it('la venta copiada es la que habría escrito VentaPgRepository (referencias, jsonb, aplanados, hijas)', async () => {
    const repo = new VentaPgRepository(base.servicio);
    const copiada = await en(A, () => repo.buscarPorId(hex(VENTA_1)));
    const escrita = await en(C, () => repo.crear(ventaDominio('FV-000001') as never));
    expect(copiada).not.toBeNull();
    expect(sinVolatiles(copiada)).toEqual(sinVolatiles(escrita));
    expect(copiada).toMatchObject({
      total: 8501.25,
      platform: { code: 'rappi', externalId: 'R-1', commissionEstimate: 850.5 },
      documentoFiscal: { solicitado: 'factura', cude: 'abc' },
      delivery: { status: 'entregado', dispatchedAt: new Date('2026-10-14T16:00:00.000Z') },
    });
    expect(copiada!.lines.map((l) => l.sku)).toEqual(['CAFE', 'CAFE2']); // en el orden del arreglo
    expect(copiada!.components?.[0]?.consumedLots?.map((l) => l.qty)).toEqual([25, 15]);
    // La venta mínima toma defaults y nulos.
    const minima = await base.db.select().from(sales).where(and(eq(sales.businessId, A), eq(sales.saleNumber, 'FVC-000001')));
    expect(minima[0]).toMatchObject({ status: 'completed', orderType: 'mostrador', tip: 0, deliveryFee: 0, packaging: [], platformCode: null, offlineId: null, delivery: null });
    expect(await base.db.select().from(saleLines).where(eq(saleLines.businessId, A))).toHaveLength(4);
  });

  it('la cuenta por cobrar copiada se lee igual por CuentaCobrarPgRepository (abonos y descuentos en orden)', async () => {
    const repo = new CuentaCobrarPgRepository(base.servicio);
    const copiada = await en(A, () => repo.buscarPorId(hex(COBRAR)));
    const escrita = await en(C, () => repo.crear({ ...cobrarDominio, saleId: undefined } as never));
    expect(sinVolatiles(copiada)).toEqual(sinVolatiles(escrita));
    expect(copiada!.payments.map((p) => p.amount)).toEqual([100_000.25, 100_000]);
    expect(copiada!.ajustes).toEqual([{ date: '2026-09-25', amount: 3000, returnId: 'dev-1', motivo: 'devolución', userEmail: 'a@a.co' }]);
    const pagar = await en(A, () => new CuentaPagarPgRepository(base.servicio).buscarPorId(hex(PAGAR)));
    expect(pagar!.payments.map((p) => p.amount)).toEqual([150_000.25, 250_000]);
  });

  it('el producto vendible, la lista de precios, el cliente y la orden de compra se leen igual que lo escrito por su repositorio', async () => {
    const productos = new ProductoVendiblePgRepository(base.servicio);
    const copiadoP = await en(A, () => productos.buscarPorId(hex(PRODUCTO)));
    const escritoP = await en(C, () => productos.crear({ ...productoDominio, inventoryProductId: hex(PROD) } as never));
    expect(sinVolatiles(copiadoP)).toEqual(sinVolatiles(escritoP));
    expect(copiadoP!.recipe.map((r) => r.qty)).toEqual([2, 0.5]);
    expect(copiadoP!.packaging).toHaveLength(1);

    const listas = new ListaPreciosPgRepository(base.servicio);
    const copiadaL = await en(A, () => listas.buscarPorId(hex(LISTA)));
    const escritaL = await en(C, () =>
      listas.crear({ name: 'Mayoristas', discountPercent: 7.5, items: [{ catalogProductId: hex(PRODUCTO), price: 9000.5, minQty: 10 }, { catalogProductId: hex(PRODUCTO), price: 8000 }] } as never),
    );
    expect(sinVolatiles(copiadaL)).toEqual(sinVolatiles(escritaL));

    const clientes = new ClientePgRepository(base.servicio);
    const copiadoC = await en(A, () => clientes.buscarPorId(hex(CLIENTE)));
    const escritoC = await en(C, () =>
      clientes.crear({ name: 'Ana', docNumber: '123', docType: 'CC', creditLimit: 250_000.5, responsabilidadesFiscales: ['R-99-PN'], priceListId: hex(LISTA), active: true } as never),
    );
    expect(sinVolatiles(copiadoC)).toEqual(sinVolatiles(escritoC));

    const ordenes = new OrdenCompraPgRepository(base.servicio);
    const copiadaO = await en(A, () => ordenes.buscarPorId(hex(ORDEN_COMPRA)));
    const escritaO = await en(C, () => ordenes.crear(ordenCompraDominio as never));
    // La recepción la agrega el repositorio aparte: la comparación es de cabecera y renglones.
    expect(sinVolatiles({ ...copiadaO, receipts: [] })).toEqual(sinVolatiles({ ...escritaO, receipts: [] }));
    expect(copiadaO!.receipts).toHaveLength(1);
    expect(copiadaO!.receipts[0]).toMatchObject({ date: '2026-10-05', lines: [{ lineIndex: 0, qty: 4, lotCode: 'L1' }], payableId: hex(PAGAR) });
  });

  it('repetir la copia no duplica ni cambia nada, y las verificaciones siguen OK', async () => {
    const tablas = ['sales', 'sale_lines', 'sale_components', 'sale_component_lots', 'sale_faltantes', 'finance_receivables', 'finance_receivable_payments', 'finance_payable_payments', 'purchase_orders', 'purchase_order_lines', 'purchase_order_receipts', 'sales_counters', 'catalog_product_lines', 'price_list_items', 'customers'];
    const antes = await Promise.all(tablas.map((t) => contar(t)));
    const otra = await correr(true);
    expect(await Promise.all(tablas.map((t) => contar(t)))).toEqual(antes);
    const inf = de(otra, A);
    expect(inf.copias.filter((c) => !/counters|counter/.test(c.nombre)).every((c) => c.insertados === 0 && c.problemas.length === 0)).toBe(true);
    expect(inf.copias.find((c) => c.nombre === 'sales')?.yaEstaban).toBe(3);
    expect(inf.verificaciones.filter((v) => !v.ok)).toEqual([]);
  });

  it('en seco no escribe nada nuevo', async () => {
    const antes = await contar('sales');
    const seco = await correr(false);
    expect(await contar('sales')).toBe(antes);
    expect(de(seco, A).aplicado).toBe(false);
  });
});
