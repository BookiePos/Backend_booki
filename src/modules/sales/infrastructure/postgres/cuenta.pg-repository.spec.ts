import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import { CuentaPgRepository } from './cuenta.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = 'cccccccccccccccccccccccc';
const PROD = 'dddddddddddddddddddddddd';
const linea = (o: Record<string, unknown> = {}) => ({
  productId: PROD,
  sku: 'S1',
  name: 'Café',
  unit: 'und',
  qty: 2,
  unitPrice: 3000,
  lineTotal: 6000,
  ...o,
});
const nueva = (o: Record<string, unknown> = {}) =>
  ({ orderNumber: 'C-1', sedeId: SEDE, status: 'open', openedById: 'u1', openedByEmail: 'a@b.co', lines: [linea(), linea({ sku: 'S2' })], ...o }) as never;

describe('CuentaPgRepository', () => {
  let base: BasePrueba;
  let repo: CuentaPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new CuentaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('crear: devuelve la forma de Mongo (defaults, id/_id, sin campos nulos); número repetido es ClaveDuplicadaError', async () => {
    const c = await en(A, () => repo.crear(nueva()));
    expect(c).toMatchObject({ orderNumber: 'C-1', sedeId: SEDE, status: 'open', paymentSeq: 0, saleIds: [] });
    expect(c._id).toBe(c.id);
    expect(c.lines.map((l) => l.paidQty)).toEqual([0, 0]);
    for (const k of ['label', 'note', 'saleId', 'closedAt', 'restaurantOrderId', 'businessId']) expect(c).not.toHaveProperty(k);
    const err = await en(A, () => repo.crear(nueva())).catch((e) => e);
    expect(err).toBeInstanceOf(ClaveDuplicadaError);
    expect((err as ClaveDuplicadaError).restriccion).toBe('numero_de_cuenta');
    expect(await en(A, () => repo.buscarPorId('no-es-id'))).toBeNull();
  });

  it('listarPorSede por estado y actualizar (undefined quita el campo)', async () => {
    const c1 = await en(A, () => repo.crear(nueva({ label: 'Mesa 1' })));
    const c2 = await en(A, () => repo.crear(nueva({ orderNumber: 'C-2' })));
    await en(A, () => repo.actualizar(c1.id, { status: 'closed' }));
    expect((await en(A, () => repo.listarPorSede(SEDE, 'open'))).map((x) => x.id)).toEqual([c2.id]);
    const u = await en(A, () => repo.actualizar(c1.id, { label: undefined, note: 'n' }));
    expect(u).toMatchObject({ note: 'n', status: 'closed' });
    expect(u).not.toHaveProperty('label');
    expect(await en(A, () => repo.actualizar('ffffffffffffffffffffffff', { note: 'x' }))).toBeNull();
  });

  it('tomarCobro: exige abierta y la secuencia leída; escribe lo pagado y cierra', async () => {
    const c = await en(A, () => repo.crear(nueva()));
    const cierre = new Date('2026-10-01T00:00:00Z');
    const t = await en(A, () => repo.tomarCobro(c.id, 0, [1, 2], cierre));
    expect(t).toMatchObject({ paymentSeq: 1, status: 'closed', closedAt: cierre });
    expect(t!.lines.map((l) => l.paidQty)).toEqual([1, 2]);
    // Quien llega con la secuencia vieja pierde.
    expect(await en(A, () => repo.tomarCobro(c.id, 0, [2, 2]))).toBeNull();
  });

  it('tomarCobro concurrente: solo uno gana', async () => {
    const c = await en(A, () => repo.crear(nueva()));
    const r = await en(A, () => Promise.all([repo.tomarCobro(c.id, 0, [1, 0]), repo.tomarCobro(c.id, 0, [2, 0])]));
    expect(r.filter(Boolean)).toHaveLength(1);
  });

  it('devolverCobro reabre y quita closedAt; enlazarVenta guarda la última y todas', async () => {
    const c = await en(A, () => repo.crear(nueva()));
    await en(A, () => repo.tomarCobro(c.id, 0, [2, 2], new Date()));
    await en(A, () => repo.devolverCobro(c.id, [0, 1]));
    const d = (await en(A, () => repo.buscarPorId(c.id)))!;
    expect(d.status).toBe('open');
    expect(d).not.toHaveProperty('closedAt');
    expect(d.lines.map((l) => l.paidQty)).toEqual([0, 1]);
    await en(A, () => repo.enlazarVenta(c.id, PROD));
    await en(A, () => repo.enlazarVenta(c.id, SEDE));
    expect(await en(A, () => repo.buscarPorId(c.id))).toMatchObject({ saleId: SEDE, saleIds: [PROD, SEDE] });
  });

  it('aislamiento: B no ve ni cobra la cuenta de A, y puede repetir el número', async () => {
    const c = await en(A, () => repo.crear(nueva()));
    expect(await en(B, () => repo.buscarPorId(c.id))).toBeNull();
    expect(await en(B, () => repo.listarPorSede(SEDE, 'open'))).toEqual([]);
    expect(await en(B, () => repo.tomarCobro(c.id, 0, [1, 1]))).toBeNull();
    await en(B, () => repo.enlazarVenta(c.id, PROD));
    expect((await en(A, () => repo.buscarPorId(c.id)))!.saleIds).toEqual([]);
    await en(B, () => repo.crear(nueva()));
  });

  it('un número o un responsable en blanco se rechaza como en Mongoose', async () => {
    for (const campo of ['orderNumber', 'openedById', 'openedByEmail']) {
      const err = await en(A, () => repo.crear(nueva({ [campo]: '' }))).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(ClaveDuplicadaError);
    }
  });
});
