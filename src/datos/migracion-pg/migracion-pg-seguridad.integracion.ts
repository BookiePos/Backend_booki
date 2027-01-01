import { mongo } from 'mongoose';
import type { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { levantarMongod } from '../../integracion/mongo-real';
import { basePrueba, type BasePrueba } from '../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness } from '../../shared/tenancy/tenant-context';
import { migrar, type OpcionesCopia } from './ejecutar';
import { fuenteDesdeCliente } from './fuente-mongo';
import { formatearInforme } from './informe';
import { COPIADORES } from './registro';
import type { BdPg } from './tipos';

/** Cuándo confirma la copia y cuándo se niega (auditoría del copiador, 2027-01-01). */
const { ObjectId } = mongo;
const oid = () => new ObjectId();
const A = oid().toHexString();
const B = oid().toHexString();
const fecha = new Date('2026-10-14T15:30:00.000Z');
const marcas = { createdAt: fecha, updatedAt: fecha };
const SEDE = oid();
const FIADO = oid();

const fiado = (extra: Record<string, unknown> = {}) => ({
  _id: FIADO, sedeId: SEDE, customerName: 'Ana', issueDate: '2026-10-14', dueDate: '2026-11-14', amount: 100_000,
  paidAmount: 0, status: 'open', createdByEmail: 'a@a.co', payments: [], ajustes: [], ...marcas, ...extra,
});
const abono = { date: '2026-10-20', amount: 50_000, method: 'cash', userEmail: 'a@a.co', createdAt: fecha };

describe('copia Mongo → Postgres: cuándo confirma', () => {
  let mongod: MongoMemoryServer;
  let cliente: mongo.MongoClient;
  let base: BasePrueba;
  const db = (id: string) => cliente.db(dbNameForBusiness(id));
  const NOMBRES = ['sedes', 'finance_receivables', 'finance_categories'];
  const correr = async (empresa: string, o: Partial<OpcionesCopia> = {}) => {
    const [i] = await migrar(
      base.db as unknown as BdPg,
      fuenteDesdeCliente(cliente, 'bookipos_control'),
      { control: false, empresas: empresa },
      { aplicar: true, copiadores: COPIADORES.filter((c) => NOMBRES.includes(c.nombre)), ...o },
    );
    return i!;
  };
  const contar = async (tabla: string) =>
    (await base.pg.query<{ n: number }>(`select count(*)::int as n from app.${tabla}`)).rows[0]!.n;

  beforeAll(async () => {
    mongod = await levantarMongod();
    cliente = new mongo.MongoClient(mongod.getUri());
    await cliente.connect();
    base = await basePrueba();
  });
  afterAll(async () => {
    await cliente?.close();
    await mongod?.stop();
    await base?.cerrar();
  });
  beforeEach(async () => {
    await base.vaciar();
    await cliente.db('bookipos_control').dropDatabase();
    await cliente.db('bookipos_control').collection('businesses').insertMany(
      [A, B].map((id) => ({ _id: new ObjectId(id), name: id, dbName: dbNameForBusiness(id) })),
    );
    for (const id of [A, B]) await db(id).dropDatabase();
    await db(A).collection('sedes').insertOne({ _id: SEDE, code: 'P01', name: 'Principal', ...marcas });
    await db(A).collection('finance_receivables').insertOne(fiado());
  });

  it('confirma cuando todo cuadra', async () => {
    const i = await correr(A);
    expect(i.fallo).toBeUndefined();
    expect(i.verificaciones.filter((v) => !v.ok)).toEqual([]);
    expect(i.aplicado).toBe(true);
    expect(await contar('finance_receivables')).toBe(1);
  });

  it('un documento que no cabe deshace la empresa entera, salvo --aceptar-diferencias', async () => {
    await db(A).collection('finance_receivables').insertOne(fiado({ _id: oid(), amount: -5 }));
    const i = await correr(A);
    expect(i).toMatchObject({ aplicado: false, revertido: true });
    expect(formatearInforme(i)).toContain('NO APLICADO');
    expect(await contar('finance_receivables')).toBe(0);
    expect((await correr(A, { aceptarDiferencias: true })).aplicado).toBe(true);
    expect(await contar('finance_receivables')).toBe(1);
  });

  it('se niega a copiar sobre tablas con filas', async () => {
    await correr(A);
    expect((await correr(A)).fallo).toMatch(/ya hay filas.*finance_receivables/);
    expect((await correr(A, { sobreExistente: true })).aplicado).toBe(true);
  });

  it('sobre filas viejas no cuelga hijas nuevas y el cambio de estado sale como diferencia', async () => {
    await correr(A);
    await db(A).collection('finance_receivables').updateOne({ _id: FIADO }, { $set: { status: 'partial', payments: [abono] } });
    const i = await correr(A, { sobreExistente: true, aceptarDiferencias: true });
    expect(await contar('finance_receivable_payments')).toBe(0);
    expect(i.verificaciones.filter((v) => !v.ok).map((v) => v.concepto)).toContain('valores de status con distinto conteo');
  });

  it('una base sin usuarios ni sedes es un fallo, no un «todo OK» de ceros', async () => {
    expect((await correr(B)).fallo).toMatch(/no tiene usuarios ni sedes/);
  });

  it('ids repetidos de otra empresa (base clonada) se reportan, no «ya estaban»', async () => {
    await correr(A);
    await db(B).collection('sedes').insertOne({ _id: oid(), code: 'P01', name: 'Otra', ...marcas });
    await db(B).collection('finance_receivables').insertOne(fiado());
    const i = await correr(B);
    const c = i.copias.find((x) => x.nombre === 'finance_receivables')!;
    expect(c).toMatchObject({ insertados: 0, yaEstaban: 0, problemas: [{ id: FIADO.toHexString(), motivo: expect.stringContaining('otra empresa') }] });
    expect(i.aplicado).toBe(false);
  });

  it('sin contador del libro en Mongo lo crea y cuadra; el contador antiguo nc: también se copia', async () => {
    const renglon = (debit: number, credit: number) => ({ accountCode: '1105', accountName: 'Caja', debit, credit });
    await db(A).collection('ledger_journal_entries').insertOne({
      number: 'AS-000013', date: '2026-10-14', description: 'venta', sourceType: 'sale', sourceId: 'V1', createdByEmail: 'a@a.co',
      lines: [renglon(100, 0), renglon(0, 100)], totalDebit: 100, totalCredit: 100, ...marcas,
    });
    await db(A).collection('counters').insertOne({ _id: `nc:${SEDE.toHexString()}` as never, seq: 1 });
    const i = await correr(A, { copiadores: COPIADORES });
    expect([i.fallo, i.copias.flatMap((c) => c.problemas), i.verificaciones.filter((v) => !v.ok), i.sinCopiador]).toEqual([undefined, [], [], []]);
    expect(i.aplicado).toBe(true);
    const seq = async (t: string) => (await base.pg.query(`select clave, seq::int from app.${t}`)).rows;
    expect(await seq('ledger_counters')).toEqual([{ clave: 'ledger:asiento', seq: 13 }]);
    expect(await seq('sales_counters')).toEqual([{ clave: `nc:${SEDE.toHexString()}`, seq: 1 }]);
  });

  it('las empresas se leen de su servidor, no del de control', async () => {
    const usado: string[] = [];
    const falso = (nombre: string) =>
      ({ db: (d: string) => ({ collection: () => ({ countDocuments: async () => (usado.push(`${nombre}:${d}`), 0) }) }) }) as unknown as mongo.MongoClient;
    const f = fuenteDesdeCliente(falso('control'), 'ctl', falso('empresas'));
    await f.contar({ tipo: 'control' }, 'x');
    await f.contar({ tipo: 'empresa', dbName: dbNameForBusiness(A) }, 'x');
    expect(usado).toEqual(['control:ctl', `empresas:${dbNameForBusiness(A)}`]);
  });
});
