import { asc, eq, sql } from 'drizzle-orm';
import { mongo } from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { levantarMongod } from '../../integracion/mongo-real';
import { coreParameters } from '../../modules/core-params/infrastructure/postgres/core-params.schema';
import { AsientoPgRepository } from '../../modules/core-ledger/infrastructure/postgres/asiento.pg-repository';
import {
  ledgerCounters,
  ledgerJournalEntries as E,
  ledgerJournalLines as L,
} from '../../modules/core-ledger/infrastructure/postgres/core-ledger.schema';
import { users } from '../../modules/core-auth/infrastructure/postgres/core-auth.schema';
import { businesses } from '../../modules/control/infrastructure/postgres/control.schema';
import { SedePgRepository } from '../../modules/sedes/infrastructure/postgres/sede.pg-repository';
import { sedes } from '../../modules/sedes/infrastructure/postgres/sedes.schema';
import { stockLots, stockMovements } from '../../modules/inventory/infrastructure/postgres/inventory.schema';
import { basePrueba, type BasePrueba } from '../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../shared/tenancy/tenant-context';
import { migrar } from './ejecutar';
import { fuenteDesdeCliente } from './fuente-mongo';
import { formatearInforme, hayDiferencias } from './informe';
import { COPIADORES, validarRegistro } from './registro';
import type { BdPg, InformeAlcance } from './tipos';

/**
 * Copia Mongo → Postgres de punta a punta: un mongod en memoria con dos empresas
 * y un Postgres real en proceso (PGlite). La empresa A está limpia; la B trae los
 * casos que NO caben (asiento descuadrado, origen vivo duplicado, nombre en blanco).
 */
const { ObjectId } = mongo;
const oid = () => new ObjectId();

const A = new ObjectId().toHexString();
const B = new ObjectId().toHexString();
const C = 'cccccccccccccccccccccccc'; // empresa que escribe con los repositorios, para comparar filas
const ahora = new Date('2026-10-14T15:30:00.123Z');
const marcas = { createdAt: ahora, updatedAt: ahora };

const SEDE_A = oid();
const SEDE_A_HEX = SEDE_A.toHexString();
const EMISOR_A = oid();
const PRODUCTO_A = oid();
const ASIENTO_REVERSADO = oid();
const ASIENTO_CONTRA = oid();
const ASIENTO_DESCUADRADO = oid();
const ASIENTO_ORIGEN_2 = oid();
const USUARIO_BLANCO = oid();

const renglones = (monto: number, sedeId?: InstanceType<typeof ObjectId>) => [
  { accountCode: '1105', accountName: 'Caja', debit: monto, credit: 0, ...(sedeId ? { sedeId } : {}) },
  { accountCode: '4135', accountName: 'Ventas', debit: 0, credit: monto, memo: 'venta' },
];
const asiento = (n: number, extra: Record<string, unknown> = {}, monto = 1000) => ({
  _id: oid(),
  number: `AS-${String(n).padStart(6, '0')}`,
  date: '2026-10-14',
  sourceType: 'sale',
  sourceId: `venta-${n}`,
  lines: renglones(monto, SEDE_A),
  totalDebit: monto,
  totalCredit: monto,
  reversalOf: null,
  reversedBy: null,
  ...marcas,
  ...extra,
});

describe('migración Mongo → Postgres (fase 4)', () => {
  let mongod: MongoMemoryServer;
  let cliente: mongo.MongoClient;
  let base: BasePrueba;
  let bd: BdPg;
  let fuente: ReturnType<typeof fuenteDesdeCliente>;
  const mongoDe = (id: string) => cliente.db(dbNameForBusiness(id));
  const en = <T>(empresa: string, fn: () => Promise<T>) =>
    TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);

  const correr = (aplicar: boolean): Promise<InformeAlcance[]> =>
    migrar(bd, fuente, { control: true, empresas: 'todas' }, { aplicar, aceptarDiferencias: true, sobreExistente: true, copiadores: COPIADORES, registro: COPIADORES });
  const de = (informes: InformeAlcance[], alcance: string) => informes.find((i) => i.alcance === alcance)!;

  beforeAll(async () => {
    validarRegistro();
    mongod = await levantarMongod();
    cliente = new mongo.MongoClient(mongod.getUri());
    await cliente.connect();
    base = await basePrueba();
    bd = base.db as unknown as BdPg;
    fuente = fuenteDesdeCliente(cliente, 'bookipos_control');

    // ── Control ──────────────────────────────────────────────────────────────
    const ctl = cliente.db('bookipos_control');
    await ctl.collection('businesses').insertMany([
      { _id: new ObjectId(A), name: 'Empresa A', nit: '900111', plan: 'pro', tipoNegocio: 'restaurante', status: 'active', dbName: dbNameForBusiness(A), ownerEmail: 'a@a.co', addOns: { nomina: true }, docsThisMonth: 3, docCredits: 40, docCreditPayments: ['p1'], ...marcas },
      { _id: new ObjectId(B), name: 'Empresa B', plan: 'basic', tipoNegocio: 'retail', status: 'trial', dbName: dbNameForBusiness(B), ownerEmail: 'b@b.co', ...marcas },
    ] as never);
    await ctl.collection('business_directory').insertMany([
      { _id: oid(), email: 'a@a.co', username: 'dueno_a', businessId: A, dbName: dbNameForBusiness(A), ...marcas },
      { _id: oid(), email: 'b@b.co', businessId: B, dbName: dbNameForBusiness(B), ...marcas },
    ]);
    await ctl.collection('password_resets').insertOne({ _id: oid(), email: 'a@a.co', businessId: A, dbName: dbNameForBusiness(A), userId: oid().toHexString(), tokenHash: 'h1', expiresAt: ahora, ...marcas });
    await ctl.collection('registros_pendientes').insertMany([
      { _id: oid(), email: 'nuevo@x.co', tipo: 'confirmacion', tokenHash: 't', datos: { nombre: 'Nuevo', nested: { n: 1 } }, passwordHash: 'bcrypt', expiresAt: ahora, envios: 2, ...marcas },
      { _id: oid(), email: 'ya@x.co', tipo: 'aviso', expiresAt: ahora, ...marcas },
    ]);
    await ctl.collection('login_fallos').insertOne({ _id: 'a@a.co' as never, hits: 4, hasta: ahora });

    // ── Empresa A (limpia) ──────────────────────────────────────────────────
    const a = mongoDe(A);
    await a.collection('users').insertMany([
      { _id: oid(), email: 'dueno@a.co', username: 'dueno_a', passwordHash: 'h', name: 'Dueño A', role: 'owner', extraPermissions: ['x.y'], sedeIds: [SEDE_A, 'cadena-sin-objectid'], active: true, ...marcas },
      { _id: oid(), email: 'caja@a.co', passwordHash: 'h', name: 'Cajero', ...marcas }, // role, active y permisos ausentes: default
    ] as never);
    await a.collection('roles').insertOne({ _id: oid(), key: 'cashier', name: 'Cajero', permissions: ['sale.create'], isSystem: true, ...marcas });
    await a.collection('invitations').insertOne({ _id: oid(), email: 'inv@a.co', role: 'cashier', tokenHash: 'th', status: 'pending', expiresAt: ahora, invitedBy: oid(), ...marcas });
    await a.collection('refresh_tokens').insertOne({ _id: oid(), jti: 'j1', userId: oid(), expiresAt: ahora, revoked: false, ...marcas });
    await a.collection('sedes').insertOne({
      _id: SEDE_A, code: 'P01', name: 'Principal', businessName: 'Mi Negocio', nit: '900111', emisorId: EMISOR_A, active: true,
      resolucionFe: { numero: '18760', prefijo: 'SETP', rangoDesde: 1, rangoHasta: 100, fechaResolucion: ahora, vigenciaDesde: ahora, claveTecnicaCifrada: { iv: 'i', tag: 't', data: 'd', v: 1 }, tieneClaveTecnica: true },
      resolucionesFe: [{ tipoDocumento: 'pos', numero: '9', prefijo: 'POS' }],
      puntosVenta: [{ placa: 'C1', ubicacion: 'Entrada' }],
      cobroDigital: { qrLlave: '@mi-llave', qrImagen: 'data:image/png;base64,AAAA', qrTitular: 'Mi Negocio' },
      ...marcas,
    });
    await a.collection('fiscal_emitters').insertOne({ _id: EMISOR_A, razonSocial: 'Mi Negocio SAS', nit: '900111', nitNorm: '900111', tipoAmbiente: '2', habilitado: false, facturaPin: { iv: 'i', tag: 't', data: 'd', v: 1 }, certVenceAt: ahora, ...marcas });
    await a.collection('core_parameters').insertMany([
      { _id: oid(), key: 'tip.pct', label: 'Propina', group: 'ventas', valueType: 'number', value: 10, sedeId: null, effectiveFrom: '2026-01-01', system: true, ...marcas },
      { _id: oid(), key: 'receipt.msg', label: 'Mensaje', group: 'ventas', valueType: 'text', value: '10', sedeId: SEDE_A, effectiveFrom: '2026-01-01', ...marcas }, // texto que parece número
      { _id: oid(), key: 'horarios', label: 'Horarios', group: 'ventas', valueType: 'json', value: { abre: '08:00', dias: [1, 2] }, effectiveFrom: '2026-01-01', ...marcas },
    ] as never);
    await a.collection('core_tax_rates').insertOne({ _id: oid(), code: 'IVA19', name: 'IVA 19%', kind: 'iva', rate: 19, effectiveFrom: '2026-01-01', active: true, system: true, ...marcas }); // sin `basis`: default
    await a.collection('core_audit_logs').insertOne({ _id: oid(), userId: oid(), userEmail: 'dueno@a.co', method: 'POST', path: '/sales', module: 'sales', statusCode: 201, success: true, detail: { id: 'x' }, at: ahora, durationMs: 12 });
    await a.collection('ledger_accounts').insertMany([
      { _id: oid(), code: '1105', name: 'Caja', type: 'asset', system: true, active: true, ...marcas },
      { _id: oid(), code: '4135', name: 'Ventas', type: 'income', system: true, ...marcas },
    ]);
    const a1 = asiento(1, { _id: ASIENTO_REVERSADO, reversedBy: ASIENTO_CONTRA });
    await a.collection('ledger_journal_entries').insertMany([
      a1,
      asiento(2, { _id: ASIENTO_CONTRA, sourceId: 'venta-1', reversalOf: ASIENTO_REVERSADO }, 1000),
      asiento(3, {}, 2500),
    ] as never);
    // Contador ATRASADO respecto del mayor asiento (3): el siguiente debe ser el 4, no el 3.
    await a.collection('counters').insertMany([
      { _id: 'ledger:asiento' as never, seq: 2 },
      { _id: `sale:${SEDE_A_HEX}` as never, seq: 77 }, // de ventas: va a sales_counters
    ]);
    await a.collection('ledger_conciliacion_pendientes').insertOne({ _id: oid(), sourceType: 'sale', sourceId: 'v9', operacion: 'registrar', error: 'boom', intentos: 2, ultimoFallo: ahora, resuelto: false, ...marcas });
    const sesion = oid();
    await a.collection('caja_sessions').insertOne({ _id: sesion, sedeId: SEDE_A, status: 'open', openingAmount: 50_000, openedById: 'u1', openedByEmail: 'caja@a.co', openedAt: ahora, offlineNotes: ['a', 'b'], ...marcas });
    await a.collection('caja_movements').insertMany([
      { _id: oid(), sessionId: sesion, sedeId: SEDE_A, type: 'in', amount: 12_500.5, userId: 'u1', userEmail: 'caja@a.co', ...marcas },
      { _id: oid(), sessionId: sesion.toHexString(), sedeId: SEDE_A_HEX, type: 'out', amount: 3000, reason: 'compra', userId: 'u1', userEmail: 'caja@a.co', ...marcas }, // referencias como cadena
    ] as never);
    const cat = oid();
    await a.collection('product_categories').insertOne({ _id: cat, name: 'Bebidas', ...marcas });
    await a.collection('products').insertOne({ _id: PRODUCTO_A, sku: 'COLA', name: 'Gaseosa', categoryId: cat, cost: 1500.25, salePrice: 3000, variantAxes: [{ name: 'tam', values: ['m'] }], ...marcas }); // unit, itemType: default
    await a.collection('stock_items').insertOne({ _id: oid(), productId: PRODUCTO_A, sedeId: SEDE_A, qty: 7.5, ...marcas });
    const lotes = ['L-2', 'L-1', 'L-3'].map((lotCode, i) => ({ _id: ObjectId.createFromTime(Math.floor(ahora.getTime() / 1000) + i), productId: PRODUCTO_A, sedeId: SEDE_A, lotCode, qty: 10 - i, initialQty: 10, unitCost: 1500, receivedAt: ahora, ...marcas }));
    await a.collection('stock_lots').insertMany(lotes as never);
    await a.collection('stock_movements').insertMany(
      [1, 2, 3].map((n) => ({ _id: ObjectId.createFromTime(Math.floor(ahora.getTime() / 1000) + n), type: 'purchase', productId: PRODUCTO_A, sedeId: SEDE_A, delta: n, balanceAfter: n * 2, userId: 'u1', ...marcas })) as never,
    );

    // ── Empresa B (con lo que no cabe) ──────────────────────────────────────
    const b = mongoDe(B);
    await b.collection('users').insertMany([
      { _id: oid(), email: 'dueno@a.co', passwordHash: 'h', name: 'Mismo correo, otra empresa', role: 'owner', ...marcas },
      { _id: USUARIO_BLANCO, email: 'blanco@b.co', passwordHash: 'h', name: '', ...marcas },
    ]);
    await b.collection('ledger_journal_entries').insertMany([
      asiento(1),
      asiento(2, { _id: ASIENTO_DESCUADRADO, lines: [{ accountCode: '1105', accountName: 'Caja', debit: 900, credit: 0 }, { accountCode: '4135', accountName: 'Ventas', debit: 0, credit: 1000 }], totalDebit: 900, totalCredit: 1000 }),
      asiento(3, { sourceId: 'venta-1' }), // mismo origen vivo que el AS-1
      asiento(4, { _id: ASIENTO_ORIGEN_2 }),
      asiento(5, { lines: [{ accountCode: '1105', accountName: 'Caja', debit: 400, credit: 0 }, { accountCode: '4135', accountName: 'Ventas', debit: 0, credit: 400 }], totalDebit: 400, totalCredit: 400 }),
    ] as never);
    await b.collection('counters').insertOne({ _id: 'ledger:asiento' as never, seq: 10 }); // contador por delante del mayor (5)
    await b.collection('counters').insertOne({ _id: 'rara:vieja' as never, seq: 2 }); // clave que nadie copia
    await b.collection('cosa_vieja').insertOne({ x: 1 }); // colección que nadie copia
  }, 180_000);

  afterAll(async () => {
    await cliente?.close();
    await mongod?.stop();
    await base?.cerrar();
  });

  const contar = async (tabla: string): Promise<number> => {
    const r = await base.pg.query<{ n: number }>(`select count(*)::int as n from app.${tabla}`);
    return r.rows[0]!.n;
  };

  it('el registro de copiadores no repite nombres y cubre las tandas 1 y 2', () => {
    expect(() => validarRegistro()).not.toThrow();
    expect(COPIADORES.map((c) => c.coleccion)).toEqual(
      expect.arrayContaining(['businesses', 'users', 'sedes', 'fiscal_emitters', 'core_parameters', 'ledger_journal_entries', 'caja_sessions', 'stock_lots']),
    );
  });

  it('en seco no escribe nada y ya reporta lo que no cabe, con su _id', async () => {
    const informes = await correr(false);
    for (const t of ['businesses', 'users', 'ledger_journal_entries', 'ledger_journal_lines', 'stock_lots']) expect(await contar(t)).toBe(0);
    expect(de(informes, 'control').aplicado).toBe(false);
    expect(hayDiferencias(informes)).toBe(true);
    const problemasB = de(informes, B).copias.flatMap((c) => c.problemas);
    expect(problemasB.map((p) => p.id)).toEqual(
      expect.arrayContaining([ASIENTO_DESCUADRADO.toHexString(), USUARIO_BLANCO.toHexString()]),
    );
    expect(formatearInforme(de(informes, B))).toContain('DIFERENCIA');
    expect(de(informes, A).sinCopiador).toEqual([]);
    expect(de(informes, B).sinCopiador).toEqual([
      { coleccion: 'cosa_vieja', documentos: 1 },
      { coleccion: 'counters', documentos: 1 },
    ]);
  });

  describe('aplicando', () => {
    let informes: InformeAlcance[];
    beforeAll(async () => {
      informes = await correr(true);
    }, 120_000);

    it('la empresa A y el control cuadran: todo OK', () => {
      for (const alcance of ['control', A]) {
        const inf = de(informes, alcance);
        expect(inf.fallo).toBeUndefined();
        expect(inf.copias.flatMap((c) => c.problemas)).toEqual([]);
        expect(inf.verificaciones.filter((v) => !v.ok)).toEqual([]);
      }
      const texto = formatearInforme(de(informes, A));
      expect(texto).toContain('OK');
      expect(texto).not.toContain('DIFERENCIA');
      const v = de(informes, A).verificaciones;
      expect(v.find((x) => x.tabla === 'ledger_journal_lines' && x.concepto === 'conteo')).toMatchObject({ mongo: 6, pg: 6 });
      expect(v.find((x) => x.concepto === 'libro cuadrado (débitos − créditos)')).toMatchObject({ pg: 0, ok: true });
      expect(v.find((x) => x.tabla === 'stock_items' && x.concepto === 'suma qty')).toMatchObject({ mongo: 7.5, pg: 7.5 });
      expect(v.find((x) => x.tabla === 'caja_movements' && x.concepto === 'suma amount')).toMatchObject({ mongo: 15_500.5, pg: 15_500.5 });
    });

    it('lo que no cabe en B se reporta y NO se copia (ni a medias); el resto sí', async () => {
      const inf = de(informes, B);
      const problemas = inf.copias.flatMap((c) => c.problemas);
      const motivoDe = (id: InstanceType<typeof ObjectId>) => problemas.find((p) => p.id === id.toHexString())?.motivo ?? '';
      expect(motivoDe(ASIENTO_DESCUADRADO)).toMatch(/descuadrado/);
      expect(motivoDe(USUARIO_BLANCO)).toMatch(/users_name_no_vacio/);
      expect(motivoDe(ASIENTO_ORIGEN_2)).toBe(''); // el AS-4 es válido
      expect(problemas.some((p) => /origen_vivo_unico/.test(p.motivo))).toBe(true);
      // Sin cabecera ni renglones del descuadrado.
      expect(await base.db.select().from(E).where(eq(E.id, ASIENTO_DESCUADRADO.toHexString()))).toEqual([]);
      expect(await base.db.select().from(L).where(eq(L.entryId, ASIENTO_DESCUADRADO.toHexString()))).toEqual([]);
      // 5 asientos − descuadrado − duplicado de origen = 3; renglones = 6.
      const n = (
        await base.db.select({ n: sql<number>`count(*)::int` }).from(E).where(eq(E.businessId, B))
      )[0]!.n;
      expect(n).toBe(3);
      const r = (
        await base.db.select({ r: sql<number>`count(*)::int` }).from(L).where(eq(L.businessId, B))
      )[0]!.r;
      expect(r).toBe(6);
      expect(inf.verificaciones.some((v) => !v.ok)).toBe(true);
      expect(hayDiferencias(informes)).toBe(true);
    });

    it('cada empresa ve solo lo suyo (RLS) aunque comparta correo', async () => {
      const correos = (e: string) => base.servicio.withTenant(e, (tx) => tx.select({ email: users.email }).from(users).orderBy(asc(users.email)));
      expect((await correos(A)).map((u) => u.email)).toEqual(['caja@a.co', 'dueno@a.co']);
      expect((await correos(B)).map((u) => u.email)).toEqual(['dueno@a.co']);
      expect(await base.servicio.withTenant(B, (tx) => tx.select().from(sedes))).toEqual([]);
      // El control lo ve la ruta de control.
      expect((await base.servicio.control((tx) => tx.select({ id: businesses.id }).from(businesses))).length).toBe(2);
    });

    it('repetir la copia no duplica ni cambia nada', async () => {
      const antes = await Promise.all(['users', 'ledger_journal_entries', 'ledger_journal_lines', 'stock_lots', 'businesses', 'ledger_counters'].map(contar));
      const otra = await correr(true);
      const despues = await Promise.all(['users', 'ledger_journal_entries', 'ledger_journal_lines', 'stock_lots', 'businesses', 'ledger_counters'].map(contar));
      expect(despues).toEqual(antes);
      // (los contadores se «actualizan» al repetir: sube al mayor, no duplica)
      expect(de(otra, A).copias.filter((c) => c.coleccion !== 'counters').every((c) => c.insertados === 0 && c.problemas.length === 0)).toBe(true);
      expect(de(otra, A).copias.find((c) => c.nombre === 'users')?.yaEstaban).toBe(2);
      expect(de(otra, A).verificaciones.every((v) => v.ok)).toBe(true);
    });

    it('las referencias mezcladas (ObjectId y cadena) quedan como cadena hex', async () => {
      const mov = await base.pg.query<{ session_id: string; sede_id: string }>(`select session_id, sede_id from app.caja_movements where business_id = '${A}'`);
      expect(mov.rows.map((r) => r.sede_id)).toEqual([SEDE_A_HEX, SEDE_A_HEX]);
      expect(new Set(mov.rows.map((r) => r.session_id)).size).toBe(1);
      const [u] = await base.db.select().from(users).where(eq(users.email, 'dueno@a.co')).limit(1);
      expect(u!.sedeIds).toEqual([SEDE_A_HEX, 'cadena-sin-objectid']);
    });

    it('ausentes pasan al default o a null; los Mixed conservan su tipo', async () => {
      const [cajero] = await base.db.select().from(users).where(eq(users.email, 'caja@a.co'));
      expect(cajero).toMatchObject({ role: 'cashier', active: true, extraPermissions: [], sedeIds: [], username: null });
      const params = await base.db.select().from(coreParameters).where(eq(coreParameters.businessId, A));
      const valor = (k: string) => params.find((p) => p.key === k)!.value;
      expect(valor('tip.pct')).toBe(10);
      expect(valor('receipt.msg')).toBe('10'); // texto sigue siendo texto
      expect(valor('horarios')).toEqual({ abre: '08:00', dias: [1, 2] });
      expect(params.find((p) => p.key === 'tip.pct')!.sedeId).toBeNull();
      expect(params.find((p) => p.key === 'receipt.msg')!.sedeId).toBe(SEDE_A_HEX);
    });

    it('la fila de la sede es la que habría escrito SedePgRepository', async () => {
      // Misma sede (datos de dominio) escrita por el repositorio en otra empresa.
      const repo = new SedePgRepository(base.servicio);
      const idC = oid().toHexString();
      await en(C, () =>
        repo.crear(idC, {
          code: 'P01', name: 'Principal', businessName: 'Mi Negocio', nit: '900111', emisorId: EMISOR_A.toHexString(), active: true,
          resolucionFe: { numero: '18760', prefijo: 'SETP', rangoDesde: 1, rangoHasta: 100, fechaResolucion: ahora, vigenciaDesde: ahora, claveTecnicaCifrada: { iv: 'i', tag: 't', data: 'd', v: 1 }, tieneClaveTecnica: true },
          resolucionesFe: [{ tipoDocumento: 'pos', numero: '9', prefijo: 'POS' }],
          puntosVenta: [{ placa: 'C1', ubicacion: 'Entrada' }],
          cobroDigital: { qrLlave: '@mi-llave', qrImagen: 'data:image/png;base64,AAAA', qrTitular: 'Mi Negocio' },
        } as never),
      );
      const quitar = (f: Record<string, unknown>) => {
        const { id: _i, businessId: _b, createdAt: _c, updatedAt: _u, ...resto } = f;
        return resto;
      };
      const [copiada] = await base.db.select().from(sedes).where(eq(sedes.id, SEDE_A_HEX));
      const [escrita] = await base.db.select().from(sedes).where(eq(sedes.id, idC));
      const esperada = quitar(escrita as never);
      // La del repositorio normaliza lo mismo que la copia: tipoDocumento por defecto y conImagen.
      expect(quitar(copiada as never)).toEqual(esperada);
      expect((copiada!.resolucionFe as { tipoDocumento?: string }).tipoDocumento).toBe('invoice');
      expect(copiada!.cobroQrImagen).toBe('data:image/png;base64,AAAA');
      expect(copiada!.cobroDigital).toEqual({ qrLlave: '@mi-llave', qrTitular: 'Mi Negocio', conImagen: false });
    });

    it('el asiento copiado se lee igual por AsientoPgRepository (renglones en orden, referencias como cadena)', async () => {
      const repo = new AsientoPgRepository(base.servicio);
      const leido = await en(A, () => repo.buscarPorId(ASIENTO_REVERSADO.toHexString()));
      expect(leido).toMatchObject({
        id: ASIENTO_REVERSADO.toHexString(),
        number: 'AS-000001',
        reversedBy: ASIENTO_CONTRA.toHexString(),
        reversalOf: null,
        totalDebit: 1000,
      });
      expect(leido!.lines.map((l) => [l.accountCode, l.debit, l.credit, l.sedeId ?? null, l.memo ?? null])).toEqual([
        ['1105', 1000, 0, SEDE_A_HEX, null],
        ['4135', 0, 1000, null, 'venta'],
      ]);
      // El original reversado y su contra-asiento ya no cuentan como vivos del origen.
      expect(await en(A, () => repo.buscarVivoPorOrigen('sale', 'venta-1'))).toBeNull();
    });

    it('los contadores siguen desde el número correcto: lo mismo que daría Mongo', async () => {
      const repo = new AsientoPgRepository(base.servicio);
      const siguiente = (e: string) => en(e, () => (repo as unknown as { siguienteNumero(): Promise<string> }).siguienteNumero());
      // A: contador 2, mayor AS-3 → greatest = 3 → el siguiente es el 4 (no el 3, no el 5).
      const sembradoA = await base.db.select().from(ledgerCounters).where(eq(ledgerCounters.businessId, A));
      expect(sembradoA.map((c) => [c.clave, c.seq])).toEqual([['ledger:asiento', 3]]); // sale:… va a sales_counters
      expect(await siguiente(A)).toBe('AS-000004');
      // B: contador 10 > mayor 4 copiado → el siguiente es el 11.
      expect((await base.db.select().from(ledgerCounters).where(eq(ledgerCounters.businessId, B)))[0]!.seq).toBe(10);
      expect(await siguiente(B)).toBe('AS-000011');
      // La verificación de la propia copia (antes de estos dos números gastados) dio OK en A.
      expect(de(informes, A).verificaciones.find((v) => v.concepto === 'siguiente consecutivo AS-n')).toMatchObject({ mongo: 4, pg: 4, ok: true });
    });

    it('seq de lotes y movimientos sigue el orden de _id', async () => {
      const lotes = await base.db.select().from(stockLots).where(eq(stockLots.businessId, A)).orderBy(asc(stockLots.seq));
      expect(lotes.map((l) => l.lotCode)).toEqual(['L-2', 'L-1', 'L-3']); // orden de inserción en Mongo (_id)
      const movs = await base.db.select().from(stockMovements).where(eq(stockMovements.businessId, A)).orderBy(asc(stockMovements.seq));
      expect(movs.map((m) => m.delta)).toEqual([1, 2, 3]);
    });
  });
});
