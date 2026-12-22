import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import type { RenglonCompraData } from '../../domain/compras';
import { OrdenCompraPgRepository } from './orden-compra.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';

const renglon = (extra: Partial<RenglonCompraData> = {}): RenglonCompraData => ({
  description: 'Harina',
  qty: 10,
  qtyReceived: 0,
  unitCost: 10,
  inPurchaseUnits: false,
  subtotal: 100,
  taxAmount: 0,
  ...extra,
});

describe('OrdenCompraPgRepository', () => {
  let base: BasePrueba;
  let repo: OrdenCompraPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new OrdenCompraPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  let n = 0;
  const nueva = (extra: Partial<Parameters<OrdenCompraPgRepository['crear']>[0]> = {}) => ({
    number: `OC-${String(++n).padStart(6, '0')}`,
    sedeId: SEDE,
    supplierName: 'Molinos',
    status: 'draft' as const,
    issueDate: '2026-10-13',
    lines: [renglon()],
    subtotal: 100,
    taxAmount: 0,
    total: 100,
    createdByEmail: 'a@b.co',
    ...extra,
  });

  it('crear devuelve ids como texto, alias _id, renglones y recepciones vacías, sin campos nulos', async () => {
    const prov = nuevoId();
    const prod = nuevoId();
    const oc = await enA(() =>
      repo.crear(
        nueva({
          supplierId: prov,
          lines: [renglon({ productId: prod, purchaseUnit: 'bulto', purchaseFactor: 50, taxCode: 'IVA19' }), renglon({ description: 'Flete' })],
        }),
      ),
    );
    expect(oc.id).toMatch(/^[0-9a-f]{24}$/);
    expect(oc._id).toBe(oc.id);
    expect([oc.sedeId, oc.supplierId]).toEqual([SEDE, prov]);
    expect(oc.receipts).toEqual([]);
    expect(oc.lines[0]).toMatchObject({ productId: prod, purchaseUnit: 'bulto', purchaseFactor: 50, taxCode: 'IVA19', qtyReceived: 0 });
    // El renglón libre no inventa una referencia.
    expect('productId' in oc.lines[1]!).toBe(false);
    expect('expectedDate' in oc).toBe(false);
    expect('seq' in oc).toBe(false);
    expect('businessId' in oc).toBe(false);
    expect(oc.lines.map((l) => l.description)).toEqual(['Harina', 'Flete']);
  });

  it('el texto vacío sale como cadena vacía', async () => {
    const oc = await enA(() => repo.crear(nueva({ note: '', lines: [renglon({ taxCode: '' })] })));
    expect(oc.note).toBe('');
    expect(oc.lines[0]!.taxCode).toBe('');
  });

  it('el número es único por empresa: repetido en la misma falla, en otra no', async () => {
    await enA(() => repo.crear(nueva({ number: 'OC-X' })));
    await expect(enA(() => repo.crear(nueva({ number: 'OC-X' })))).rejects.toThrow();
    await expect(enB(() => repo.crear(nueva({ number: 'OC-X' })))).resolves.toMatchObject({ number: 'OC-X' });
  });

  it('listar filtra por sede y estado y entrega la más reciente primero (aun creadas a la vez)', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva());
      const b = await repo.crear(nueva({ status: 'sent' }));
      const c = await repo.crear(nueva({ sedeId: SEDE2 }));
      expect((await repo.listar({ sedeIds: null })).map((o) => o.id)).toEqual([c.id, b.id, a.id]);
      expect((await repo.listar({ sedeIds: [SEDE] })).map((o) => o.id)).toEqual([b.id, a.id]);
      expect((await repo.listar({ sedeIds: [SEDE], estado: 'sent' })).map((o) => o.id)).toEqual([b.id]);
      expect(await repo.listar({ sedeIds: [] })).toEqual([]);
    });
  });

  it('buscarPorId con un id inválido o ausente es null', async () => {
    await enA(async () => {
      expect(await repo.buscarPorId('no-es-un-id')).toBeNull();
      expect(await repo.buscarPorId(nuevoId())).toBeNull();
    });
  });

  it('actualizar cambia proveedor y reemplaza renglones y totales juntos; lo no enviado no se toca', async () => {
    await enA(async () => {
      const oc = await repo.crear(nueva({ note: 'nota' }));
      const prov = nuevoId();
      const prod = nuevoId();
      const r = await repo.actualizar(oc.id, {
        supplierId: prov,
        renglones: { lines: [renglon({ productId: prod, qty: 1, subtotal: 1 }), renglon()], subtotal: 101, taxAmount: 0, total: 101 },
      });
      expect(r).toMatchObject({ supplierId: prov, total: 101, note: 'nota', supplierName: 'Molinos' });
      expect(r!.lines).toHaveLength(2);
      expect(r!.lines[0]!.productId).toBe(prod);
      const solo = await repo.actualizar(oc.id, { note: '' });
      expect(solo!.note).toBe('');
      expect(solo!.lines).toHaveLength(2);
      expect(await repo.actualizar(nuevoId(), { note: 'x' })).toBeNull();
      expect(await repo.actualizar('xx', { note: 'x' })).toBeNull();
    });
  });

  it('cambiarEstado fija el estado o devuelve null', async () => {
    await enA(async () => {
      const oc = await repo.crear(nueva());
      expect((await repo.cambiarEstado(oc.id, 'sent'))!.status).toBe('sent');
      expect(await repo.cambiarEstado(nuevoId(), 'sent')).toBeNull();
    });
  });

  it('reservarAvance suma al renglón solo si el avance actual es <= tope; si no, null', async () => {
    await enA(async () => {
      const oc = await repo.crear(nueva({ lines: [renglon(), renglon({ description: 'Sal' })] }));
      const r = await repo.reservarAvance(oc.id, 1, 4, 6);
      expect(r!.lines[1]!.qtyReceived).toBe(4);
      expect(r!.lines[0]!.qtyReceived).toBe(0);
      expect((await repo.reservarAvance(oc.id, 1, 2, 6))!.lines[1]!.qtyReceived).toBe(6);
      expect(await repo.reservarAvance(oc.id, 1, 1, 5)).toBeNull();
      expect(await repo.reservarAvance(oc.id, 7, 1, 5)).toBeNull();
      expect((await repo.buscarPorId(oc.id))!.lines[1]!.qtyReceived).toBe(6);
    });
  });

  it('dos reservas a la vez que no caben juntas: solo una gana', async () => {
    const oc = await enA(() => repo.crear(nueva()));
    const r = await enA(() => Promise.all([repo.reservarAvance(oc.id, 0, 10, 0), repo.reservarAvance(oc.id, 0, 10, 0)]));
    expect(r.filter(Boolean)).toHaveLength(1);
    expect((await enA(() => repo.buscarPorId(oc.id)))!.lines[0]!.qtyReceived).toBe(10);
  });

  it('devolverAvance resta lo reservado', async () => {
    await enA(async () => {
      const oc = await repo.crear(nueva());
      await repo.reservarAvance(oc.id, 0, 5, 10);
      await repo.devolverAvance(oc.id, 0, 3);
      expect((await repo.buscarPorId(oc.id))!.lines[0]!.qtyReceived).toBe(2);
      await expect(repo.devolverAvance(nuevoId(), 0, 1)).resolves.toBeUndefined();
    });
  });

  it('registrarRecepcion AGREGA (no reescribe) y fija el estado; guarda _id, payableId y la fecha', async () => {
    await enA(async () => {
      const oc = await repo.crear(nueva());
      const r1 = repo.nuevoIdRecepcion();
      const r2 = repo.nuevoIdRecepcion();
      const cxp = nuevoId();
      await repo.registrarRecepcion(oc.id, { _id: r1, date: '2026-10-13', lines: [{ lineIndex: 0, qty: 1, lotCode: 'L1' }], userEmail: 'a@b.co', payableId: cxp }, 'partial');
      await repo.registrarRecepcion(oc.id, { _id: r2, date: '2026-10-14', lines: [{ lineIndex: 0, qty: 2 }], userEmail: 'a@b.co', note: '' }, 'received');
      const leida = (await repo.buscarPorId(oc.id))!;
      expect(leida.status).toBe('received');
      expect(leida.receipts.map((r) => r._id)).toEqual([r1, r2]);
      expect(leida.receipts[0]).toMatchObject({ payableId: cxp, lines: [{ lineIndex: 0, qty: 1, lotCode: 'L1' }] });
      expect(leida.receipts[0]!.at).toBeInstanceOf(Date);
      expect('payableId' in leida.receipts[1]!).toBe(false);
      expect(leida.receipts[1]!.note).toBe('');
      expect(leida.lines).toHaveLength(1);
    });
  });

  it('dos recepciones a la vez se conservan las dos', async () => {
    const oc = await enA(() => repo.crear(nueva()));
    await enA(() =>
      Promise.all(
        [1, 2].map((i) =>
          repo.registrarRecepcion(oc.id, { _id: repo.nuevoIdRecepcion(), date: '2026-10-13', lines: [{ lineIndex: 0, qty: i }], userEmail: 'a@b.co' }, 'partial'),
        ),
      ),
    );
    expect((await enA(() => repo.buscarPorId(oc.id)))!.receipts).toHaveLength(2);
  });

  it('registrarRecepcion sobre una orden inexistente no deja huérfanos', async () => {
    await enA(() => repo.registrarRecepcion(nuevoId(), { _id: nuevoId(), date: '2026-10-13', lines: [], userEmail: 'a@b.co' }, 'partial'));
    const { rows } = await base.pg.query<{ n: number }>('select count(*)::int n from app.purchase_order_receipts');
    expect(rows[0]!.n).toBe(0);
  });

  it('nuevoIdRecepcion entrega ids distintos de 24 hex', () => {
    const a = repo.nuevoIdRecepcion();
    expect(a).toMatch(/^[0-9a-f]{24}$/);
    expect(repo.nuevoIdRecepcion()).not.toBe(a);
  });

  it('aislamiento: la empresa B no ve ni modifica órdenes de A', async () => {
    const oc = await enA(() => repo.crear(nueva()));
    await enA(() => repo.registrarRecepcion(oc.id, { _id: nuevoId(), date: '2026-10-13', lines: [], userEmail: 'a@b.co' }, 'partial'));
    await enB(async () => {
      expect(await repo.buscarPorId(oc.id)).toBeNull();
      expect(await repo.listar({ sedeIds: null })).toEqual([]);
      expect(await repo.actualizar(oc.id, { note: 'x' })).toBeNull();
      expect(await repo.cambiarEstado(oc.id, 'cancelled' as never)).toBeNull();
      expect(await repo.reservarAvance(oc.id, 0, 1, 10)).toBeNull();
      await repo.devolverAvance(oc.id, 0, 5);
      await repo.registrarRecepcion(oc.id, { _id: nuevoId(), date: '2026-10-13', lines: [], userEmail: 'x' }, 'received');
    });
    const a = (await enA(() => repo.buscarPorId(oc.id)))!;
    expect(a.status).toBe('partial');
    expect('note' in a).toBe(false);
    expect(a.lines[0]!.qtyReceived).toBe(0);
    expect(a.receipts).toHaveLength(1);
  });
});
