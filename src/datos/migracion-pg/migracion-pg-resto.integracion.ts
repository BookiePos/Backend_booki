import { eq, sql } from 'drizzle-orm';
import { mongo } from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { levantarMongod } from '../../integracion/mongo-real';
import { AsistenciaPgRepository } from '../../modules/attendance/infrastructure/postgres/asistencia.pg-repository';
import { SuscripcionPgRepository } from '../../modules/billing/infrastructure/postgres/suscripcion.pg-repository';
import { PagoPgRepository } from '../../modules/billing/infrastructure/postgres/pago.pg-repository';
import { DocumentoElectronicoPgRepository } from '../../modules/einvoicing/infrastructure/postgres/documento-electronico.pg-repository';
import { DocumentoNominaPgRepository } from '../../modules/einvoicing/infrastructure/postgres/documento-nomina.pg-repository';
import { FolioPgRepository } from '../../modules/einvoicing/infrastructure/postgres/folio.pg-repository';
import { HabilitacionFacturaPgRepository } from '../../modules/einvoicing/infrastructure/postgres/habilitacion.pg-repository';
import { EmpleadoPgRepository } from '../../modules/employees/infrastructure/postgres/empleado.pg-repository';
import { FacturaEscaneadaPgRepository } from '../../modules/invoice-scan/infrastructure/postgres/factura-escaneada.pg-repository';
import { CorridaNominaPgRepository } from '../../modules/payroll/infrastructure/postgres/corrida-nomina.pg-repository';
import { LiquidacionPgRepository } from '../../modules/payroll/infrastructure/postgres/liquidacion.pg-repository';
import { QuincenaNominaPgRepository } from '../../modules/payroll/infrastructure/postgres/quincena-nomina.pg-repository';
import { OrdenProduccionPgRepository } from '../../modules/production/infrastructure/postgres/orden-produccion.pg-repository';
import { ComandaPgRepository } from '../../modules/restaurant/infrastructure/postgres/comanda.pg-repository';
import { restaurantOrderItems, restaurantOrders } from '../../modules/restaurant/infrastructure/postgres/restaurant.schema';
import { ContadorPgRepository } from '../../modules/sales/infrastructure/postgres/contador.pg-repository';
import { salesCounters } from '../../modules/sales/infrastructure/postgres/sales.schema';
import { basePrueba, type BasePrueba } from '../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../shared/tenancy/tenant-context';
import { migrar } from './ejecutar';
import { fuenteDesdeCliente } from './fuente-mongo';
import { formatearInforme, hayDiferencias } from './informe';
import { COPIADORES, validarRegistro } from './registro';
import type { BdPg, InformeAlcance } from './tipos';

/**
 * Copia de la tanda 3 («resto»): producción, restaurante, empleados, asistencia,
 * nómina, factura electrónica (con sus folios), billing (control) e invoice-scan.
 * Empresa A limpia; B con lo que no cabe. La fila copiada se lee con el
 * repositorio Pg de cada módulo y, en los documentos fiscales y la corrida, se
 * compara con la que escribe el propio repositorio en otra empresa (C).
 */
const { ObjectId } = mongo;
const oid = () => new ObjectId();
const hex = (o: InstanceType<typeof ObjectId>) => o.toHexString();

const A = new ObjectId().toHexString();
const B = new ObjectId().toHexString();
const C = 'dddddddddddddddddddddddd';
const ahora = new Date('2026-10-14T15:30:00.123Z');
const marcas = { createdAt: ahora, updatedAt: ahora };

const SEDE = oid();
const INSUMO = oid();
const TERMINADO = oid();
const MESA = oid();
const COMANDA = oid();
const ITEM1 = oid();
const ITEM2 = oid();
const CARGO = oid();
const EMP = oid();
const CORRIDA = oid();
const QUINCENA = oid();
const LIQ = oid();
const DOC_FE = oid();
const VENTA = oid();
const DOC_NE = oid();
const EMISOR = oid();
const SCAN = oid();
// Casos de B que no caben
const EMP_BLANCO = oid();
const COMANDA_MALA = oid();
const DOC_PREFIJO = oid();
const NE_AJUSTE_1 = oid(); // entra primero (orden de _id): ocupa el predecesor
const NE_AJUSTE_2 = oid();
const CORRIDA_MALA = oid();

const colilla = {
  employeeId: hex(EMP),
  employeeName: 'Ana Pérez',
  docNumber: '123',
  sedeId: hex(SEDE),
  salarioBase: 1_423_500,
  salaryType: 'ordinario',
  diasTrabajados: 30,
  breakdown: { devengado: 1_623_500, auxilioTransporte: 200_000, detalle: { horas: 0 } },
  otrasDeduccionesDetalle: [{ concept: 'Préstamo', amount: 50_000, source: 'manual' }],
  pagadoQuincena: 754_810,
  totalDevengado: 1_623_500,
  totalDeducciones: 163_880,
  netoPagar: 1_459_620,
  costoEmpleador: 2_123_500,
  alertas: ['sin EPS'],
};
const totalesCorrida = { devengado: 1_623_500, deducciones: 163_880, neto: 1_459_620, aportes: 300_000, provisiones: 200_000, costo: 2_123_500 };

const documentoFe = {
  type: 'invoice',
  saleId: VENTA,
  ventaFiscal: VENTA,
  sedeId: SEDE,
  prefix: 'SETP',
  number: 990000001,
  fullNumber: 'SETP990000001',
  issueDate: '2026-10-14',
  issueTime: '10:30:00-05:00',
  emisor: { name: 'Mi Negocio SAS', nit: '900.111-1', nitNorm: '900111' },
  adquiriente: { name: 'Consumidor final', docNumber: '222222222222' },
  lines: [{ description: 'Café', quantity: 1, unitPrice: 10_000, lineTotal: 10_000 }], // sin ivaRate: default del repositorio
  taxableBase: 8403,
  ivaTotal: 1597,
  total: 10_000,
  payableAmount: 10_000,
  cufe: 'cufe-sha384-abc',
  dianStatus: 'accepted',
  respuestaDian: { recibidaAt: '2026-10-14T15:31:00.000Z', applicationResponse: 'PD94bWw=' },
  candadoNotas: { token: 't1', hasta: ahora },
  createdByEmail: 'caja@a.co',
};

const documentoNe = (extra: Record<string, unknown> = {}) => ({
  sedeId: SEDE,
  emisor: { name: 'Mi Negocio SAS', nit: '900111', nitNorm: '900111' },
  empleado: { employeeId: EMP, docNumber: '123', nombre: 'Ana Pérez' },
  periodo: '2026-10',
  tipoXml: '102',
  prefix: 'NE',
  number: 3,
  fullNumber: 'NE3',
  issueDate: '2026-10-31',
  issueTime: '23:00:00-05:00',
  tipoAmbiente: '2',
  cune: 'cune-ne-3',
  totales: { devengadosCentavos: 162_350_000, deduccionesCentavos: 16_388_000, comprobanteCentavos: 145_962_000 },
  vigente: true,
  dianStatus: 'accepted',
  createdByEmail: 'rrhh@a.co',
  ...marcas,
  ...extra,
});

describe('migración Mongo → Postgres, tanda 3 (resto)', () => {
  let mongod: MongoMemoryServer;
  let cliente: mongo.MongoClient;
  let base: BasePrueba;
  let bd: BdPg;
  let fuente: ReturnType<typeof fuenteDesdeCliente>;
  let informes: InformeAlcance[];
  const mongoDe = (id: string) => cliente.db(dbNameForBusiness(id));
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
  const correr = (aplicar: boolean) =>
    migrar(bd, fuente, { control: true, empresas: 'todas' }, { aplicar, aceptarDiferencias: true, sobreExistente: true, copiadores: COPIADORES, registro: COPIADORES });
  const de = (lista: InformeAlcance[], alcance: string) => lista.find((i) => i.alcance === alcance)!;
  const contar = async (tabla: string): Promise<number> =>
    (await base.pg.query<{ n: number }>(`select count(*)::int as n from app.${tabla}`)).rows[0]!.n;
  /** Objeto de dominio sin lo que cambia entre dos escrituras (ids y marcas de tiempo). */
  const sinIds = (o: object) => {
    const { id: _i, _id: _u, createdAt: _c, updatedAt: _a, ...resto } = o as Record<string, unknown>;
    return resto;
  };

  beforeAll(async () => {
    validarRegistro();
    mongod = await levantarMongod();
    cliente = new mongo.MongoClient(mongod.getUri());
    await cliente.connect();
    base = await basePrueba();
    bd = base.db as unknown as BdPg;
    fuente = fuenteDesdeCliente(cliente, 'bookipos_control');

    // ── Control (incluye billing) ───────────────────────────────────────────
    const ctl = cliente.db('bookipos_control');
    await ctl.collection('businesses').insertMany([
      { _id: new ObjectId(A), name: 'Empresa A', plan: 'pro', tipoNegocio: 'restaurante', status: 'active', dbName: dbNameForBusiness(A), ownerEmail: 'a@a.co', ...marcas },
      { _id: new ObjectId(B), name: 'Empresa B', plan: 'basic', tipoNegocio: 'retail', status: 'trial', dbName: dbNameForBusiness(B), ownerEmail: 'b@b.co', ...marcas },
    ] as never);
    await ctl.collection('subscriptions').insertOne({ _id: oid(), businessId: A, plan: 'pro', billingCycle: 'monthly', addOns: { nomina: true }, paymentSourceId: 1_234_567_890_123, customerEmail: 'a@a.co', amountInCents: 9_900_000, status: 'active', currentPeriodEnd: ahora, nextChargeAt: ahora, failedAttempts: 0, ...marcas });
    await ctl.collection('billing_payments').insertOne({ _id: oid(), businessId: A, reference: 'BK-ref-1', kind: 'subscription', amountInCents: 9_900_000, status: 'approved', plan: 'pro', applied: true, effectsDone: ['plan', 'correo'], applyVersion: 2, ...marcas });
    await ctl.collection('billing_payment_methods').insertOne({ _id: oid(), businessId: A, paymentSourceId: 1_234_567_890_123, customerEmail: 'a@a.co', brand: 'VISA', lastFour: '4242', ...marcas });

    // ── Empresa A (limpia) ──────────────────────────────────────────────────
    const a = mongoDe(A);
    await a.collection('sedes').insertOne({ _id: oid(), code: 'P01', name: 'Principal', ...marcas }); // sin sedes ni usuarios la copia se niega
    await a.collection('bom_recipes').insertOne({ _id: oid(), productId: TERMINADO, name: 'Pan', outputQty: 10, lines: [{ productId: INSUMO, qty: 2, unit: 'kg' }], extraCost: 500, packagingCost: 0, active: true, ...marcas });
    const orden = (n: number) => ({
      _id: oid(), number: `OP-${String(n).padStart(6, '0')}`, sedeId: SEDE, status: 'done', date: '2026-10-14', productId: TERMINADO, productName: 'Pan', unit: 'und',
      plannedQty: 10, producedQty: 9, lines: [{ productId: INSUMO, name: 'Harina', qtyPlanned: 2, qtyConsumed: 2, unitCost: 500, subtotal: 1000 }],
      extraCost: 500, materialsCost: 1000, totalCost: 1500, unitCost: 166.67, lotCode: `OP-L${n}`, createdByEmail: 'pan@a.co', completedAt: ahora, ...marcas,
    });
    await a.collection('production_orders').insertMany([orden(1), orden(2)] as never);
    await a.collection('restaurant_tables').insertOne({ _id: MESA, sedeId: SEDE, name: 'Mesa 1', zone: 'Terraza', seats: 4, status: 'occupied', currentOrderId: COMANDA, active: true, ...marcas });
    await a.collection('restaurant_orders').insertOne({
      _id: COMANDA, number: 'CMD-000001', sedeId: SEDE, tableId: MESA, tableName: 'Mesa 1', zone: 'Terraza', guests: 2, status: 'sent',
      items: [
        { _id: ITEM1, productId: oid(), name: 'Café', qty: 2, unitPrice: 3000, station: 'barra', sentToKitchen: true },
        { _id: ITEM2, name: 'Agua', qty: 1, unitPrice: 2000, note: 'fría', sentToKitchen: true },
      ],
      subtotal: 8000, incRate: 8, incAmount: 640, tipRate: 10, tipAccepted: true, tipAmount: 800, total: 9440, waiterEmail: 'mesero@a.co', sentAt: ahora, ...marcas,
    });
    await a.collection('positions').insertOne({ _id: CARGO, name: 'Cocinero', active: true, ...marcas });
    await a.collection('employees').insertOne({
      _id: EMP, docNumber: '123', firstName: 'Ana', lastName: 'Pérez', positionId: CARGO, positionName: 'Cocinero', sedeId: SEDE,
      contractType: null, hireDate: '2026-01-01', salary: 1_423_500, salaryType: 'ordinario', status: 'activo', documents: [{ type: 'cedula', number: '123' }], ...marcas,
    }); // docType ausente y contractType null: default del repositorio
    await a.collection('attendance_records').insertOne({ _id: oid(), sedeId: SEDE, employeeId: EMP, employeeName: 'Ana Pérez', workDate: '2026-10-14', checkIn: '08:00', checkOut: '17:00', hours: 8, ...marcas });
    await a.collection('attendance_edit_requests').insertOne({ _id: oid(), sedeId: SEDE, employeeId: hex(EMP), employeeName: 'Ana Pérez', workDate: '2026-10-14', proposedCheckOut: '18:00', reason: 'olvidé marcar', status: 'pending', ...marcas });
    await a.collection('payroll_runs').insertOne({
      _id: CORRIDA, period: '2026-10', coverage: 'all', sedeId: null, status: 'cerrada', closedAt: ahora,
      pago: { medio: '42', fecha: '2026-10-31', declaradoPor: 'dueno@a.co', declaradoEn: ahora },
      slips: [{ ...colilla, sedeId: SEDE }], totals: totalesCorrida, createdByEmail: 'rrhh@a.co', ...marcas,
    });
    await a.collection('payroll_quincenas').insertOne({
      _id: QUINCENA, period: '2026-10', coverage: 'all', sedeId: null, estado: 'pagada', pago: { medio: '42', fecha: '2026-10-15' }, total: 754_810,
      lineas: [{ employeeId: hex(EMP), employeeName: 'Ana Pérez', sedeId: SEDE, dias: 15, sueldo: 711_750, auxilioTransporte: 100_000, salud: 28_470, pension: 28_470, neto: 754_810 }],
      registradaPor: 'rrhh@a.co', ...marcas,
    });
    await a.collection('payroll_deductions').insertOne({ _id: oid(), employeeId: hex(EMP), employeeName: 'Ana Pérez', concept: 'Préstamo', amount: 50_000, date: '2026-10-01', status: 'applied', appliedRunId: CORRIDA, appliedPeriod: '2026-10', ...marcas });
    await a.collection('payroll_novedades').insertOne({ _id: oid(), employeeId: hex(EMP), tipo: 'incapacidad_general', fechaInicio: '2026-10-05', fechaFin: '2026-10-07', ...marcas });
    await a.collection('payroll_liquidaciones').insertOne({ _id: LIQ, employeeId: hex(EMP), employeeName: 'Ana Pérez', fechaInicio: '2026-01-01', fechaRetiro: '2026-10-31', motivo: 'renuncia', salarioBase: 1_423_500, breakdown: { total: 2_000_000, netoPagar: 2_000_000 }, estado: 'aprobada', pago: { medio: '10', fecha: '2026-10-31' }, aprobadaEn: ahora, ...marcas });
    await a.collection('payroll_pagos_prestaciones').insertOne({ _id: oid(), employeeId: hex(EMP), tipo: 'prima', monto: 700_000, periodoDesde: '2026-01-01', periodoHasta: '2026-06-30', dias: 180, pago: { medio: '42', fecha: '2026-06-30' }, ...marcas });
    await a.collection('electronic_documents').insertOne({ _id: DOC_FE, ...documentoFe, ...marcas });
    await a.collection('payroll_e_documents').insertOne({ _id: DOC_NE, ...documentoNe() });
    await a.collection('einvoicing_habilitaciones').insertOne({ _id: oid(), emisorId: EMISOR, sedeId: SEDE, clase: 'fe', conjunto: { iniciadaAt: '2026-10-01T12:00:00.000Z', documentos: [{ n: 1, estado: 'aceptado' }] }, ...marcas });
    await a.collection('invoice_scans').insertOne({
      _id: SCAN, pages: [{ path: 'facturas/a/1.jpg', extractedAt: ahora, raw: { proveedor: 'X' } }], status: 'review', extractions: 2,
      draft: { total: 50_000 }, supplierDocNumber: '800', invoiceNumber: 'F-1', supplierId: oid(), supplierMatch: 'exact', sedeId: SEDE, uploaderSedeIds: [SEDE],
      lineDecisions: [{ index: 0, target: 'inventory', productId: INSUMO }], appliedTo: { expenseIds: [] }, history: [{ at: ahora, action: 'upload', by: 'caja@a.co' }],
      createdByEmail: 'caja@a.co', ...marcas,
    });
    await a.collection('supplier_item_aliases').insertOne({ _id: oid(), supplierId: oid(), rawText: 'harina 50k', productId: INSUMO, hits: 3, lastUsedAt: ahora, ...marcas });
    await a.collection('counters').insertMany([
      { _id: 'production_order' as never, seq: 1 }, // atrasado: el mayor es OP-2
      { _id: 'restaurant_order' as never, seq: 5 }, // adelantado: CMD-1
      { _id: `fe:${hex(SEDE)}:SETP` as never, seq: 7 },
      { _id: 'nomina:900111:NE' as never, seq: 1 }, // atrasado: el mayor es NE3
      { _id: `sale:${hex(SEDE)}` as never, seq: 77 }, // de ventas
      { _id: 'purchase_order' as never, seq: 4 }, // de compras
    ]);

    // ── Empresa B (lo que no cabe) ──────────────────────────────────────────
    const b = mongoDe(B);
    await b.collection('sedes').insertOne({ _id: oid(), code: 'P01', name: 'Principal', ...marcas }); // sin sedes ni usuarios la copia se niega
    await b.collection('employees').insertOne({ _id: EMP_BLANCO, docNumber: '9', firstName: '', lastName: 'Sin nombre', ...marcas });
    await b.collection('restaurant_orders').insertOne({ _id: COMANDA_MALA, number: 'CMD-000001', sedeId: SEDE, tableId: MESA, tableName: 'Mesa 1', items: [{ _id: oid(), name: 'Café', qty: 0, unitPrice: 3000 }], waiterEmail: 'm@b.co', ...marcas });
    await b.collection('electronic_documents').insertOne({ _id: DOC_PREFIJO, ...documentoFe, prefix: 'setp ', saleId: oid(), ventaFiscal: undefined, ...marcas });
    const ajuste = (id: InstanceType<typeof ObjectId>, n: number) =>
      documentoNe({ _id: id, tipoXml: '103', tipoNota: 1, prefix: 'NA', number: n, fullNumber: `NA${n}`, cune: `cune-na-${n}`, predecesor: { cune: 'cune-ne-1', numero: 'NE1' }, ocupaPredecesor: true, vigente: false });
    await b.collection('payroll_e_documents').insertMany([ajuste(NE_AJUSTE_1, 1), ajuste(NE_AJUSTE_2, 2)] as never);
    await b.collection('payroll_runs').insertOne({ _id: CORRIDA_MALA, period: '2026-10', coverage: 'all', status: 'borrador', slips: [{ ...colilla, employeeName: undefined }], totals: totalesCorrida, ...marcas });

    informes = await correr(true);
  }, 240_000);

  afterAll(async () => {
    await cliente?.close();
    await mongod?.stop();
    await base?.cerrar();
  });

  it('el registro cubre las colecciones de la tanda 3', () => {
    expect(COPIADORES.map((c) => c.coleccion)).toEqual(
      expect.arrayContaining([
        'bom_recipes', 'production_orders', 'restaurant_tables', 'restaurant_orders', 'positions', 'employees',
        'attendance_records', 'attendance_edit_requests', 'payroll_settings', 'payroll_runs', 'payroll_quincenas',
        'payroll_deductions', 'payroll_novedades', 'payroll_liquidaciones', 'payroll_pagos_prestaciones',
        'electronic_documents', 'payroll_e_documents', 'einvoicing_habilitaciones', 'payroll_habilitaciones',
        'subscriptions', 'billing_payments', 'billing_payment_methods', 'invoice_scans', 'supplier_item_aliases',
      ]),
    );
  });

  it('A y el control cuadran: sin problemas y todas las cifras OK', () => {
    for (const alcance of ['control', A]) {
      const inf = de(informes, alcance);
      expect(inf.fallo).toBeUndefined();
      expect(inf.copias.flatMap((c) => c.problemas)).toEqual([]);
      expect(inf.verificaciones.filter((v) => !v.ok)).toEqual([]);
    }
    const v = de(informes, A).verificaciones;
    const fila = (tabla: string, concepto: string) => v.find((x) => x.tabla === tabla && x.concepto === concepto);
    expect(fila('payroll_runs', 'suma totals.neto')).toMatchObject({ mongo: 1_459_620, pg: 1_459_620 });
    expect(fila('payroll_run_slips', 'suma netoPagar')).toMatchObject({ mongo: 1_459_620, pg: 1_459_620 });
    expect(fila('payroll_quincena_lineas', 'suma neto')).toMatchObject({ mongo: 754_810, pg: 754_810 });
    expect(fila('electronic_documents', 'suma total')).toMatchObject({ mongo: 10_000, pg: 10_000 });
    expect(fila('payroll_e_documents', 'suma totales.comprobanteCentavos')).toMatchObject({ mongo: 145_962_000, pg: 145_962_000 });
    expect(fila('restaurant_order_items', 'conteo')).toMatchObject({ mongo: 2, pg: 2 });
    expect(fila('sales_counters', 'claves con siguiente consecutivo distinto')).toMatchObject({ mongo: 0, pg: 0 });
    expect(fila('payroll_liquidaciones', 'suma breakdown.total')).toMatchObject({ mongo: 2_000_000, pg: 2_000_000 });
    const control = de(informes, 'control').verificaciones;
    expect(control.find((x) => x.tabla === 'subscriptions' && x.concepto === 'suma amountInCents')).toMatchObject({ mongo: 9_900_000, pg: 9_900_000 });
  });

  it('lo que no cabe en B se reporta con su _id y no se copia (ni a medias)', async () => {
    const inf = de(informes, B);
    const problemas = inf.copias.flatMap((c) => c.problemas);
    const motivo = (id: InstanceType<typeof ObjectId>) => problemas.find((p) => p.id === hex(id))?.motivo ?? '';
    expect(motivo(EMP_BLANCO)).toMatch(/employees_first_name_no_vacio/);
    expect(motivo(COMANDA_MALA)).toMatch(/restaurant_order_items_qty_check/);
    expect(motivo(DOC_PREFIJO)).toMatch(/prefix «setp » sin normalizar/);
    expect(motivo(NE_AJUSTE_2)).toMatch(/nomina_103_un_ajuste_por_predecesor/);
    expect(motivo(NE_AJUSTE_1)).toBe('');
    expect(motivo(CORRIDA_MALA)).toMatch(/colilla 0: employeeName/);
    // La comanda mala no dejó cabecera sin ítems.
    expect(await base.db.select().from(restaurantOrders).where(eq(restaurantOrders.id, hex(COMANDA_MALA)))).toEqual([]);
    expect(await base.db.select().from(restaurantOrderItems).where(eq(restaurantOrderItems.businessId, B))).toEqual([]);
    expect(hayDiferencias(informes)).toBe(true);
    expect(formatearInforme(inf)).toContain('DIFERENCIA');
  });

  it('producción y restaurante: los repositorios leen la orden y la comanda (ítems en orden, con su _id)', async () => {
    const ordenes = await en(A, () => new OrdenProduccionPgRepository(base.servicio).buscarPorNumeros(['OP-000001', 'OP-000002']));
    expect(ordenes).toHaveLength(2);
    expect(ordenes[0]).toMatchObject({ sedeId: hex(SEDE), productId: hex(TERMINADO), totalCost: 1500, unitCost: 166.67, completedAt: ahora });
    expect(ordenes[0]!.lines[0]).toMatchObject({ productId: hex(INSUMO), subtotal: 1000 });
    const comanda = await en(A, () => new ComandaPgRepository(base.servicio).buscarPorId(hex(COMANDA)));
    expect(comanda).toMatchObject({ number: 'CMD-000001', tableId: hex(MESA), total: 9440, tipAmount: 800, sentAt: ahora });
    expect(comanda!.items.map((i) => [i._id, i.name, i.qty, i.unitPrice, i.note ?? null])).toEqual([
      [hex(ITEM1), 'Café', 2, 3000, null],
      [hex(ITEM2), 'Agua', 1, 2000, 'fría'],
    ]);
  });

  it('empleados y asistencia: defaults del repositorio y referencias como cadena', async () => {
    const emp = await en(A, () => new EmpleadoPgRepository(base.servicio).buscarPorId(hex(EMP)));
    expect(emp).toMatchObject({ docType: 'CC', contractType: 'indefinido', positionId: hex(CARGO), salary: 1_423_500 });
    expect(emp!.documents).toEqual([{ type: 'cedula', number: '123', status: 'pendiente' }]);
    const turno = await en(A, () => new AsistenciaPgRepository(base.servicio).buscar({ sedeId: hex(SEDE), employeeId: hex(EMP), workDate: '2026-10-14' } as never));
    expect(turno).toMatchObject({ hours: 8, checkIn: '08:00', employeeId: hex(EMP) });
  });

  it('nómina: la corrida copiada es la misma que escribe CorridaNominaPgRepository', async () => {
    const repo = new CorridaNominaPgRepository(base.servicio);
    const copiada = await en(A, () => repo.buscarPorId(hex(CORRIDA)));
    const escrita = await en(C, async () => {
      const c = await repo.crear({ period: '2026-10', coverage: 'all', sedeId: null, status: 'borrador', slips: [colilla as never], totals: totalesCorrida, createdByEmail: 'rrhh@a.co' });
      return repo.cerrar(c.id, { closedAt: ahora, pago: { medio: '42', fecha: '2026-10-31', declaradoPor: 'dueno@a.co', declaradoEn: ahora } });
    });
    expect(sinIds(copiada!)).toEqual(sinIds(escrita!));
    expect(copiada!.totals).toEqual(totalesCorrida);
    const quincena = await en(A, () => new QuincenaNominaPgRepository(base.servicio).buscarPorId(hex(QUINCENA)));
    expect(quincena).toMatchObject({ pago: { medio: '42', fecha: '2026-10-15' }, total: 754_810, sedeId: null });
    expect(quincena!.lineas).toEqual([{ employeeId: hex(EMP), employeeName: 'Ana Pérez', sedeId: hex(SEDE), dias: 15, sueldo: 711_750, auxilioTransporte: 100_000, recargos: 0, horasExtra: 0, salud: 28_470, pension: 28_470, fsp: 0, neto: 754_810 }]);
    const liq = await en(A, () => new LiquidacionPgRepository(base.servicio).buscarPorId(hex(LIQ)));
    expect(liq).toMatchObject({ pago: { medio: '10', fecha: '2026-10-31' }, estado: 'aprobada', breakdown: { total: 2_000_000 } });
  });

  it('factura electrónica: documento y nómina se leen igual que los que escribe el repositorio', async () => {
    const repo = new DocumentoElectronicoPgRepository(base.servicio);
    const copiado = await en(A, () => repo.buscarPorId(hex(DOC_FE)));
    const escrito = await en(C, async () => {
      const d = await repo.crear({ ...documentoFe, saleId: hex(VENTA), ventaFiscal: hex(VENTA), sedeId: hex(SEDE) } as never);
      return repo.buscarPorId(d.id);
    });
    expect(sinIds(copiado!)).toEqual(sinIds(escrito!));
    expect(copiado).toMatchObject({ cufe: 'cufe-sha384-abc', number: 990000001, prefix: 'SETP', total: 10_000 });
    expect(copiado!.lines[0]).toMatchObject({ ivaRate: 0, unitCode: '94' });
    // respuestaDian guarda texto ISO (no se revive); candadoNotas sí vuelve a Date.
    expect((copiado as unknown as { candadoNotas: { hasta: unknown } }).candadoNotas.hasta).toEqual(ahora);

    const repoNe = new DocumentoNominaPgRepository(base.servicio);
    const ne = await en(A, () => repoNe.buscarPorId(hex(DOC_NE)));
    const neEscrito = await en(C, async () => {
      const { createdAt: _c, updatedAt: _u, ...datos } = documentoNe({ sedeId: hex(SEDE), empleado: { employeeId: hex(EMP), docNumber: '123', nombre: 'Ana Pérez' } });
      return repoNe.crear(datos);
    });
    expect(sinIds(ne!)).toEqual(sinIds(neEscrito));
    expect(ne).toMatchObject({ cune: 'cune-ne-3', number: 3, empleado: { employeeId: hex(EMP) } });

    const hab = await en(A, () => new HabilitacionFacturaPgRepository(base.servicio).buscar(hex(EMISOR), 'fe'));
    expect((hab!.conjunto as unknown as { iniciadaAt: unknown }).iniciadaAt).toBe('2026-10-01T12:00:00.000Z');
  });

  it('folios y contadores: el siguiente número es el mismo que daría Mongo', async () => {
    const folios = new FolioPgRepository(base.servicio);
    const contador = new ContadorPgRepository(base.servicio);
    const claves = (await base.db.select().from(salesCounters).where(eq(salesCounters.businessId, A))).map((f) => [f.clave, f.seq]);
    expect(Object.fromEntries(claves)).toEqual({
      production_order: 2, // greatest(1, OP-2)
      restaurant_order: 5, // greatest(5, CMD-1)
      [`fe:${hex(SEDE)}:SETP`]: 7, // tal cual
      'nomina:900111:NE': 3, // greatest(1, NE3)
      [`sale:${hex(SEDE)}`]: 77, // los copiadores de ventas y compras comparten la tabla
      purchase_order: 4,
    });
    expect(await en(A, () => folios.leer(`fe:${hex(SEDE)}:SETP`))).toBe(7);
    expect(await en(A, () => folios.siguiente('nomina:900111:NE'))).toBe(4);
    expect(await en(A, () => contador.siguiente('production_order'))).toBe(3);
    expect(await en(A, () => contador.siguiente('restaurant_order'))).toBe(6);
  });

  it('billing va por la ruta de control e invoice-scan revive solo sus fechas', async () => {
    const sus = await new SuscripcionPgRepository(base.servicio).buscarPorEmpresa(A);
    expect(sus).toMatchObject({ businessId: A, paymentSourceId: 1_234_567_890_123, amountInCents: 9_900_000, nextChargeAt: ahora, addOns: { nomina: true } });
    const pago = await new PagoPgRepository(base.servicio).buscarPorReferencia('BK-ref-1');
    expect(pago).toMatchObject({ businessId: A, effectsDone: ['plan', 'correo'], applied: true });
    // Ninguna empresa ve las tablas de control por RLS de empresa.
    expect((await base.pg.query(`select business_id from app.invoice_scans`)).rows).toEqual([{ business_id: A }]);
    const scan = await en(A, () => new FacturaEscaneadaPgRepository(base.servicio).buscarPorId(hex(SCAN)));
    expect(scan!.pages[0]!.extractedAt).toEqual(ahora);
    expect(scan!.history[0]!.at).toEqual(ahora);
    expect(scan).toMatchObject({ uploaderSedeIds: [hex(SEDE)], draft: { total: 50_000 }, extractions: 2 });
  });

  it('repetir la copia no duplica ni cambia nada', async () => {
    const tablas = ['production_orders', 'restaurant_orders', 'restaurant_order_items', 'employees', 'payroll_runs', 'payroll_run_slips', 'payroll_quincena_lineas', 'electronic_documents', 'payroll_e_documents', 'subscriptions', 'billing_payments', 'invoice_scans'];
    const antes = await Promise.all(tablas.map(contar));
    const otra = await correr(true);
    expect(await Promise.all(tablas.map(contar))).toEqual(antes);
    for (const alcance of ['control', A]) {
      expect(de(otra, alcance).copias.filter((c) => c.coleccion !== 'counters').every((c) => c.insertados === 0 && c.problemas.length === 0)).toBe(true);
    }
    // Los contadores ya gastados en la prueba anterior (4, 3, 6) no bajan al repetir.
    const [f] = await base.db.select({ seq: salesCounters.seq }).from(salesCounters).where(sql`${salesCounters.businessId} = ${A} and ${salesCounters.clave} = 'nomina:900111:NE'`);
    expect(f!.seq).toBe(4);
  });
});
