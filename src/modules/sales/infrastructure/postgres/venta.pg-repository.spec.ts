import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import { VentaPgRepository } from './venta.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = 'cccccccccccccccccccccccc';
const SEDE2 = 'dddddddddddddddddddddddd';
const PROD = 'eeeeeeeeeeeeeeeeeeeeeeee';
const INSUMO = 'ffffffffffffffffffffffff';
const LOTE = '111111111111111111111111';
const CAJA = '222222222222222222222222';

let n = 0;
const venta = (o: Record<string, unknown> = {}) =>
  ({
    saleNumber: `FV-${String(++n).padStart(6, '0')}`,
    sedeId: SEDE,
    cashierId: 'u1',
    cashierEmail: 'a@b.co',
    status: 'completed',
    lines: [
      { productId: PROD, sku: 'S1', name: 'Café', unit: 'und', qty: 2, unitPrice: 3000, lineTotal: 6000, discountAmount: 0, ivaRate: 0, taxKind: 'inc', taxRate: 8, taxBase: 5556, taxAmount: 444, consumedLots: [] },
    ],
    components: [
      { productId: INSUMO, sku: 'I1', name: 'Grano', unit: 'g', qty: 40, cost: 800, consumedLots: [{ lotId: LOTE, qty: 40, unitCost: 20 }] },
    ],
    packaging: [],
    packagingExplicit: false,
    subtotal: 6000,
    discountTotal: 0,
    taxableBase: 5556,
    taxTotal: 444,
    total: 6000,
    bagTaxTotal: 0,
    tip: 0,
    orderType: 'mostrador',
    deliveryFee: 0,
    payment: { method: 'cash', received: 10000, change: 4000 },
    ...o,
  }) as never;

describe('VentaPgRepository', () => {
  let base: BasePrueba;
  let repo: VentaPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new VentaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('crear: devuelve el árbol completo con la forma de Mongo (hijas, defaults, sin campos nulos)', async () => {
    const v = await en(A, () => repo.crear(venta({ customer: { name: 'Ana ' }, delivery: { address: 'Cra 1', dispatchedAt: new Date('2026-10-01T10:00:00Z') } })));
    expect(v).toMatchObject({ sedeId: SEDE, status: 'completed', total: 6000, tip: 0, orderType: 'mostrador', packaging: [], customer: { name: 'Ana' } });
    expect(v._id).toBe(v.id);
    expect(v.lines).toEqual([
      { productId: PROD, sku: 'S1', name: 'Café', unit: 'und', qty: 2, unitPrice: 3000, lineTotal: 6000, discountAmount: 0, ivaRate: 0, taxKind: 'inc', taxRate: 8, taxBase: 5556, taxAmount: 444, consumedLots: [] },
    ]);
    expect(v.components).toEqual([
      { productId: INSUMO, sku: 'I1', name: 'Grano', unit: 'g', qty: 40, cost: 800, consumedLots: [{ lotId: LOTE, qty: 40, unitCost: 20 }] },
    ]);
    // Las fechas del domicilio vuelven como Date aunque viajen en jsonb; el estado toma su default.
    expect(v.delivery).toEqual({ address: 'Cra 1', status: 'pendiente', dispatchedAt: new Date('2026-10-01T10:00:00Z') });
    for (const k of ['seller', 'discount', 'payments', 'customerId', 'offlineId', 'platform', 'documentoFiscal', 'offlineOverride', 'notaAnulacion', 'businessId', 'seq']) {
      expect(v).not.toHaveProperty(k);
    }
    expect(v.createdAt).toBeInstanceOf(Date);
    expect((await en(A, () => repo.buscarPorId(v.id)))).toEqual(v);
    expect(await en(A, () => repo.buscarPorId('no-es-id'))).toBeNull();
  });

  it('crear: traduce el índice único que chocó', async () => {
    await en(A, () => repo.crear(venta({ saleNumber: 'FV-X', offlineId: 'off-1', platform: { code: 'rappi', externalId: 'P1' } })));
    const r = (p: Record<string, unknown>) => en(A, () => repo.crear(venta(p))).catch((e: ClaveDuplicadaError) => e.restriccion);
    expect(await r({ saleNumber: 'FV-X' })).toBe('numero_de_venta');
    expect(await r({ offlineId: 'off-1' })).toBe('llave_de_cobro');
    expect(await r({ platform: { code: 'rappi', externalId: 'P1' } })).toBe('pedido_plataforma');
    // Otra sede repite el número; otra plataforma repite el código externo.
    await en(A, () => repo.crear(venta({ saleNumber: 'FV-X', sedeId: SEDE2 })));
    await en(A, () => repo.crear(venta({ platform: { code: 'didi', externalId: 'P1' } })));
    expect((await en(A, () => repo.buscarPorLlave('off-1')))?.saleNumber).toBe('FV-X');
    expect(await en(A, () => repo.buscarPorLlave('nada'))).toBeNull();
  });

  it('lecturas: lista de sede paginada (recientes primero), resumen, contingencia, eliminar', async () => {
    const vs: { id: string; saleNumber: string }[] = [];
    for (let i = 0; i < 5; i++) vs.push(await en(A, () => repo.crear(venta())));
    await en(A, () => repo.crear(venta({ status: 'void' })));
    await en(A, () => repo.crear(venta({ sedeId: SEDE2 })));
    const p1 = await en(A, () => repo.listarDeSede(SEDE, 1, 4));
    expect(p1.total).toBe(6);
    expect(p1.rows).toHaveLength(4);
    expect(p1.rows[0]!.status).toBe('void'); // la última insertada, aunque comparta created_at
    expect((await en(A, () => repo.listarDeSede(SEDE, 2, 4))).rows).toHaveLength(2);
    expect(await en(A, () => repo.resumenCompletadasDesde(SEDE, new Date(0)))).toEqual({ count: 5, total: 30000 });
    expect(await en(A, () => repo.pendientesDeContingencia(5))).toEqual({ total: 0, ventas: [] });
    await en(A, () => repo.fijarDocumentoFiscalSiNoEmitido(vs[0]!.id, { solicitado: 'pos', estado: 'pendiente_contingencia_07' } as never));
    const c = await en(A, () => repo.pendientesDeContingencia(5));
    expect(c.total).toBe(1);
    expect(c.ventas[0]!.saleNumber).toBe(vs[0]!.saleNumber);
    await en(A, () => repo.eliminar(vs[0]!.id));
    expect(await en(A, () => repo.buscarPorId(vs[0]!.id))).toBeNull();
  });

  it('ventas de un lote y empaque decidido a mano', async () => {
    const a = await en(A, () => repo.crear(venta()));
    await en(A, () => repo.crear(venta({ components: [] })));
    await en(A, () => repo.crear(venta({ sedeId: SEDE2 })));
    expect((await en(A, () => repo.listarQueConsumieronLote(LOTE, [SEDE], 10))).map((x) => x.id)).toEqual([a.id]);
    expect(await en(A, () => repo.listarQueConsumieronLote(LOTE, null, 10))).toHaveLength(2);
    expect(await en(A, () => repo.listarQueConsumieronLote(LOTE, [], 10))).toEqual([]);
    const emp = { productId: INSUMO, name: 'Bolsa', qty: 1 };
    await en(A, () => repo.crear(venta({ packaging: [emp], packagingExplicit: true })));
    const r = await en(A, () => repo.listarConEmpaqueDesde(SEDE, new Date(0), 10));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ lines: [{ productId: PROD }], packaging: [emp] });
  });

  it('completadas del rango: cada vista trae solo sus campos; [desde, hasta) y sedes', async () => {
    await en(A, () => repo.crear(venta({ deliveryFee: 2000, deliveryTax: 148, tip: 500 })));
    await en(A, () => repo.crear(venta({ sedeId: SEDE2 })));
    await en(A, () => repo.crear(venta({ status: 'void' })));
    const f = { desde: new Date(0), hasta: new Date(Date.now() + 60_000), sedeIds: [SEDE] as readonly string[] | null };
    const v = (x: Parameters<typeof repo.listarCompletadasDelRango>[1]) => en(A, () => repo.listarCompletadasDelRango(f, x));
    const ing = await v('ingresos');
    expect(ing).toHaveLength(1);
    expect(ing[0]).toMatchObject({ taxableBase: 5556, deliveryFee: 2000, deliveryTax: 148 });
    expect(ing[0]).not.toHaveProperty('lines');
    expect((await v('costos'))[0]!.components).toEqual([{ cost: 800 }]);
    expect(await v('costosYTotal')).toMatchObject([{ total: 6000, components: [{ productId: INSUMO, qty: 40, cost: 800 }] }]);
    const imp = (await v('impuestos'))[0]!;
    expect(imp).toMatchObject({ taxTotal: 444, bagTaxTotal: 0, lines: [{ taxKind: 'inc', taxAmount: 444, taxBase: 5556 }] });
    expect(await v('total')).toMatchObject([{ total: 6000 }]);
    expect(await v('cobros')).toMatchObject([{ total: 6000, tip: 500, deliveryFee: 2000, payment: { method: 'cash' } }]);
    expect(await en(A, () => repo.listarCompletadasDelRango({ ...f, sedeIds: null }, 'total'))).toHaveLength(2);
    expect(await en(A, () => repo.listarCompletadasDelRango({ ...f, sedeIds: [] }, 'total'))).toEqual([]);
    expect(await en(A, () => repo.listarCompletadasDelRango({ ...f, hasta: new Date(0) }, 'total'))).toEqual([]);
  });

  it('plataforma: busca pedidos, suma por plataforma y por cobrar, y reserva/libera para liquidar', async () => {
    const p = (code: string, ext: string, extra: Record<string, unknown> = {}) =>
      venta({ platform: { code, externalId: ext, commissionEstimate: 100 }, deliveryFee: 1000, payment: { method: 'platform' }, ...extra });
    const r1 = await en(A, () => repo.crear(p('rappi', 'R1')));
    await en(A, () => repo.crear(p('rappi', 'R2')));
    await en(A, () => repo.crear(p('didi', 'D1')));
    await en(A, () => repo.crear(p('rappi', 'R9', { status: 'void' })));
    await en(A, () => repo.crear(venta()));
    expect(await en(A, () => repo.buscarPedidoDePlataforma('rappi', 'R1'))).toEqual({ externalId: 'R1', saleNumber: r1.saleNumber });
    expect(await en(A, () => repo.buscarPedidoDePlataforma('rappi', 'R9'))).toBeNull();
    expect((await en(A, () => repo.buscarPedidosDePlataforma('rappi', ['R1', 'R2', 'R9']))).map((x) => x.externalId).sort()).toEqual(['R1', 'R2']);
    expect(await en(A, () => repo.buscarPedidosDePlataforma('rappi', []))).toEqual([]);
    const t = await en(A, () => repo.totalesDePlataformas(SEDE, {}));
    expect(t.ventas).toEqual([
      { platform: 'didi', orders: 1, sales: 7000, commissionEstimate: 100 },
      { platform: 'rappi', orders: 2, sales: 14000, commissionEstimate: 200 },
    ]);
    expect(t.porCobrar.find((x) => x.platform === 'rappi')).toEqual({ platform: 'rappi', pendingOrders: 2, pendingAmount: 14000 });
    const libres = await en(A, () => repo.listarLibresParaLiquidar([r1.id], SEDE, 'rappi'));
    expect(libres).toHaveLength(1);
    expect(libres[0]).toMatchObject({ id: r1.id, total: 6000, deliveryFee: 1000, platform: { code: 'rappi', externalId: 'R1' } });
    const liq = '333333333333333333333333';
    expect(await en(A, () => repo.reservarParaLiquidacion([r1.id], SEDE, 'rappi', liq))).toBe(1);
    expect(await en(A, () => repo.reservarParaLiquidacion([r1.id], SEDE, 'rappi', liq))).toBe(0);
    expect(await en(A, () => repo.reservarParaLiquidacion([r1.id], SEDE, 'didi', liq))).toBe(0);
    expect((await en(A, () => repo.listarPedidosDePlataforma({ sedeId: SEDE, pendientes: true, limite: 10 }))).map((x) => x.platform?.externalId).sort()).toEqual(['D1', 'R2']);
    expect(await en(A, () => repo.listarPedidosDePlataforma({ sedeId: SEDE, platform: 'rappi', limite: 10 }))).toHaveLength(2);
    // Una venta ya liquidada no se puede anular.
    expect(await en(A, () => repo.tomarParaAnular(r1.id, []))).toBeNull();
    await en(A, () => repo.liberarDeLiquidacion(liq));
    expect((await en(A, () => repo.tomarParaAnular(r1.id, [])))?.status).toBe('void');
    // Anulada, libera el código externo.
    await en(A, () => repo.crear(p('rappi', 'R1')));
  });

  it('anulación: candado por condición, deshacer, nota y faltantes pendientes', async () => {
    const v = await en(A, () =>
      repo.crear(venta({ offlineOverride: { byUserId: 'u9', at: new Date('2026-10-01T00:00:00Z'), faltantes: [{ productId: PROD, qty: 1, status: 'pendiente' }, { productId: INSUMO, qty: 2, status: 'consumiendo' }] } })),
    );
    expect(v.offlineOverride).toMatchObject({ byUserId: 'u9', faltantes: [{ productId: PROD, qty: 1, status: 'pendiente' }, { productId: INSUMO, qty: 2, status: 'consumiendo' }] });
    expect(await en(A, () => repo.tomarParaAnular(v.id, ['consumiendo', 'asiento_pendiente']))).toBeNull();
    await en(A, () => repo.marcarFaltantes(v.id, 'consumiendo', 'regularizado', { realCost: 90, regularizadoPor: 'u9' }, INSUMO));
    const t = await en(A, () => repo.tomarParaAnular(v.id, ['consumiendo', 'asiento_pendiente']));
    expect(t?.status).toBe('void');
    expect(await en(A, () => repo.tomarParaAnular(v.id, []))).toBeNull(); // ya anulada
    await en(A, () => repo.anularFaltantesPendientes(v.id));
    await en(A, () => repo.fijarNotaAnulacion(v.id, { estado: 'emitida' }));
    const r = (await en(A, () => repo.buscarPorId(v.id)))!;
    expect(r.notaAnulacion).toEqual({ estado: 'emitida' });
    expect(r.offlineOverride!.faltantes).toMatchObject([{ status: 'anulado' }, { status: 'regularizado', realCost: 90, regularizadoPor: 'u9' }]);
    await en(A, () => repo.deshacerAnulacion(v.id));
    expect((await en(A, () => repo.buscarPorId(v.id)))?.status).toBe('completed');
  });

  it('anulación: dos intentos a la vez, solo uno gana', async () => {
    const v = await en(A, () => repo.crear(venta()));
    const r = await en(A, () => Promise.all([repo.tomarParaAnular(v.id, []), repo.tomarParaAnular(v.id, [])]));
    expect(r.filter(Boolean)).toHaveLength(1);
  });

  it('documento fiscal: cada variante lleva su condición', async () => {
    const pendiente = { solicitado: 'fev', estado: 'pendiente_contingencia_07', documentoId: 'd1' } as never;
    const emitido = { solicitado: 'fev', estado: 'emitido', documentoId: 'd1', cude: 'abc', fullNumber: 'SETP1' } as never;
    const v = await en(A, () => repo.crear(venta({ documentoFiscal: pendiente })));
    const w = await en(A, () => repo.crear(venta()));
    await en(A, () => repo.fijarDocumentoFiscalSiPendiente(w.id, emitido)); // sin documento: no
    expect((await en(A, () => repo.buscarPorId(w.id)))).not.toHaveProperty('documentoFiscal');
    await en(A, () => repo.fijarDocumentoFiscalSiPendiente(v.id, emitido));
    expect((await en(A, () => repo.buscarPorId(v.id)))!.documentoFiscal).toEqual({ solicitado: 'fev', estado: 'emitido', documentoId: 'd1', cude: 'abc', fullNumber: 'SETP1' });
    await en(A, () => repo.fijarDocumentoFiscalSiNoEmitido(v.id, pendiente)); // emitido: no se pisa
    expect((await en(A, () => repo.buscarPorId(v.id)))!.documentoFiscal!.estado).toBe('emitido');
    await en(A, () => repo.fijarDocumentoFiscalSiNoEmitido(w.id, pendiente)); // sin documento: sí
    expect((await en(A, () => repo.buscarPorId(w.id)))!.documentoFiscal!.estado).toBe('pendiente_contingencia_07');
    await en(A, () => repo.fijarDocumentoFiscalSiPendienteOIgual(v.id, 'd1', pendiente)); // mismo documento: sí
    expect((await en(A, () => repo.buscarPorId(v.id)))!.documentoFiscal!.estado).toBe('pendiente_contingencia_07');
    await en(A, () => repo.fijarDocumentoFiscalSiPendienteOIgual(v.id, 'otro', emitido)); // sigue pendiente: sí
    expect((await en(A, () => repo.buscarPorId(v.id)))!.documentoFiscal!.estado).toBe('emitido');
    await en(A, () => repo.fijarDocumentoFiscalSiPendienteOIgual(v.id, 'otro', pendiente)); // emitido de otro: no
    expect((await en(A, () => repo.buscarPorId(v.id)))!.documentoFiscal!.estado).toBe('emitido');
  });

  it('faltantes offline: lista por estado, candado de regularización con vida', async () => {
    const ov = (st: string) => ({ byUserId: 'u9', at: new Date(), faltantes: [{ productId: PROD, qty: 1, status: st }] });
    const a = await en(A, () => repo.crear(venta({ offlineOverride: ov('pendiente') })));
    await en(A, () => repo.crear(venta({ offlineOverride: ov('regularizado') })));
    await en(A, () => repo.crear(venta()));
    expect((await en(A, () => repo.listarConFaltantes(SEDE, ['pendiente', 'consumiendo'], 10))).map((x) => x.id)).toEqual([a.id]);
    expect(await en(A, () => repo.listarConFaltantes(SEDE, [], 10))).toEqual([]);
    const ahora = new Date('2026-10-01T10:00:00Z');
    const t = await en(A, () => repo.tomarRegularizacion(a.id, ahora, new Date('2026-10-01T09:55:00Z')));
    expect(t!.offlineOverride!.regularizandoAt).toEqual(ahora);
    expect(await en(A, () => repo.tomarRegularizacion(a.id, ahora, new Date('2026-10-01T09:55:00Z')))).toBeNull();
    // El candado vencido se retoma.
    expect(await en(A, () => repo.tomarRegularizacion(a.id, new Date('2026-10-01T11:00:00Z'), new Date('2026-10-01T10:30:00Z')))).not.toBeNull();
    await en(A, () => repo.soltarRegularizacion(a.id));
    expect((await en(A, () => repo.buscarPorId(a.id)))!.offlineOverride).not.toHaveProperty('regularizandoAt');
    await en(A, () => repo.marcarFaltantes(a.id, 'pendiente', 'consumiendo'));
    expect((await en(A, () => repo.buscarPorId(a.id)))!.offlineOverride!.faltantes[0]!.status).toBe('consumiendo');
  });

  it('aislamiento: B no ve ni modifica las ventas de A, y puede repetir número y llave', async () => {
    const v = await en(A, () => repo.crear(venta({ saleNumber: 'FV-Z', offlineId: 'off-z', platform: { code: 'rappi', externalId: 'Z' } })));
    expect(await en(B, () => repo.buscarPorId(v.id))).toBeNull();
    expect(await en(B, () => repo.buscarPorLlave('off-z'))).toBeNull();
    expect((await en(B, () => repo.listarDeSede(SEDE, 1, 10))).total).toBe(0);
    expect(await en(B, () => repo.listarQueConsumieronLote(LOTE, null, 10))).toEqual([]);
    expect(await en(B, () => repo.tomarParaAnular(v.id, []))).toBeNull();
    expect(await en(B, () => repo.reservarParaLiquidacion([v.id], SEDE, 'rappi', LOTE))).toBe(0);
    expect(await en(B, () => repo.totalesDePlataformas(SEDE, {}))).toEqual({ ventas: [], porCobrar: [] });
    await en(B, () => repo.eliminar(v.id));
    await en(B, () => repo.anularFaltantesPendientes(v.id));
    expect((await en(A, () => repo.buscarPorId(v.id)))!.components).toHaveLength(1);
    await en(B, () => repo.crear(venta({ saleNumber: 'FV-Z', offlineId: 'off-z', platform: { code: 'rappi', externalId: 'Z' }, caja: CAJA })));
  });

  it('un número, un cajero, o el SKU, nombre o unidad de una línea o componente en blanco se rechaza como en Mongoose', async () => {
    const linea = { productId: PROD, sku: 'S1', name: 'Café', unit: 'und', qty: 2, unitPrice: 3000, lineTotal: 6000, consumedLots: [] };
    const componente = { productId: INSUMO, sku: 'I1', name: 'Grano', unit: 'g', qty: 40, cost: 800, consumedLots: [] };
    const casos: Record<string, unknown>[] = [
      { saleNumber: '' },
      { cashierId: '' },
      { cashierEmail: '' },
      ...(['sku', 'name', 'unit'] as const).flatMap((c) => [
        { lines: [{ ...linea, [c]: '' }] },
        { components: [{ ...componente, [c]: '' }] },
      ]),
    ];
    for (const caso of casos) {
      await expect(en(A, () => repo.crear(venta(caso)))).rejects.toBeInstanceOf(Error);
    }
  });
});
