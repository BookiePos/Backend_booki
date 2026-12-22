import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { sales } from '../../../sales/infrastructure/postgres/sales.schema';
import { VentaPgRepository } from '../../../sales/infrastructure/postgres/venta.pg-repository';
import { DomicilioPgRepository } from './domicilio.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = 'cccccccccccccccccccccccc';
const SEDE2 = 'dddddddddddddddddddddddd';
const ZONA = 'eeeeeeeeeeeeeeeeeeeeeeee';
const PROD = 'ffffffffffffffffffffffff';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);

let n = 0;
const venta = (o: Record<string, unknown> = {}) =>
  ({
    saleNumber: `FV-${String(++n).padStart(6, '0')}`,
    sedeId: SEDE,
    cashierId: 'u1',
    cashierEmail: 'a@b.co',
    status: 'completed',
    lines: [
      { productId: PROD, sku: 'S1', name: 'Café', unit: 'und', qty: 1, unitPrice: 3000, lineTotal: 3000, discountAmount: 0, ivaRate: 0, taxKind: 'inc', taxRate: 8, taxBase: 2778, taxAmount: 222, consumedLots: [] },
    ],
    components: [],
    packaging: [],
    packagingExplicit: false,
    subtotal: 3000,
    discountTotal: 0,
    taxableBase: 2778,
    taxTotal: 222,
    total: 3000,
    bagTaxTotal: 0,
    tip: 0,
    orderType: 'domicilio',
    deliveryFee: 5000,
    payment: { method: 'cash', received: 8000, change: 0 },
    delivery: { zoneId: ZONA, zoneName: 'Laureles', address: 'Calle 1', status: 'pendiente' },
    ...o,
  }) as never;

describe('DomicilioPgRepository', () => {
  let base: BasePrueba;
  let repo: DomicilioPgRepository;
  let ventas: VentaPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new DomicilioPgRepository(base.servicio);
    ventas = new VentaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  /** Crea una venta de la empresa A y le fija la fecha de creación. */
  const sembrar = async (o: Record<string, unknown>, creada: string) => {
    const v = await enA(() => ventas.crear(venta(o)));
    await base.db.update(sales).set({ createdAt: new Date(creada) }).where(eq(sales.id, v.id));
    return v;
  };
  const rango = { sedeId: SEDE, desde: new Date('2026-12-01T00:00:00Z'), hasta: new Date('2026-12-01T23:59:59Z') };

  describe('listarDelRango', () => {
    it('trae solo domicilios no anulados de la sede dentro del rango, los más viejos primero', async () => {
      const tarde = await sembrar({}, '2026-12-01T15:00:00Z');
      const temprano = await sembrar({}, '2026-12-01T08:00:00Z');
      await sembrar({ status: 'void' }, '2026-12-01T09:00:00Z');
      await sembrar({ orderType: 'mostrador', delivery: undefined, deliveryFee: 0 }, '2026-12-01T10:00:00Z');
      await sembrar({ sedeId: SEDE2 }, '2026-12-01T11:00:00Z');
      await sembrar({}, '2026-11-30T23:00:00Z');
      await sembrar({}, '2026-12-02T01:00:00Z');
      const r = await enA(() => repo.listarDelRango(rango, 500));
      expect(r.map((v) => v.id)).toEqual([temprano.id, tarde.id]);
      // La venta sale armada con sus hijas y la forma de siempre.
      expect(r[0]!._id).toBe(r[0]!.id);
      expect(r[0]!.lines).toHaveLength(1);
      expect(r[0]!.delivery).toEqual({ zoneId: ZONA, zoneName: 'Laureles', address: 'Calle 1', status: 'pendiente' });
    });

    it('incluye los extremos del rango, filtra por estado y topa en el límite', async () => {
      const a = await sembrar({ delivery: { address: 'x', status: 'en_camino' } }, '2026-12-01T00:00:00Z');
      const b = await sembrar({ delivery: { address: 'y', status: 'en_camino' } }, '2026-12-01T23:59:59Z');
      await sembrar({}, '2026-12-01T12:00:00Z');
      expect((await enA(() => repo.listarDelRango({ ...rango, estado: 'en_camino' }, 500))).map((v) => v.id)).toEqual([a.id, b.id]);
      expect(await enA(() => repo.listarDelRango({ ...rango, estado: 'fallido' }, 500))).toEqual([]);
      expect(await enA(() => repo.listarDelRango(rango, 2))).toHaveLength(2);
    });

    it('con la misma fecha desempata por orden de creación', async () => {
      const a = await sembrar({}, '2026-12-01T10:00:00Z');
      const b = await sembrar({}, '2026-12-01T10:00:00Z');
      const c = await sembrar({}, '2026-12-01T10:00:00Z');
      expect((await enA(() => repo.listarDelRango(rango, 500))).map((v) => v.id)).toEqual([a.id, b.id, c.id]);
    });
  });

  describe('actualizarEntrega', () => {
    it('toca solo el bloque delivery: lo demás del bloque y de la venta queda como estaba', async () => {
      const v = await sembrar({ delivery: { zoneId: ZONA, zoneName: 'Laureles', address: 'Calle 1', phone: '300', status: 'pendiente', failureReason: 'x' } }, '2026-12-01T10:00:00Z');
      const llegada = new Date('2026-12-01T10:45:00Z');
      const r = await enA(() => repo.actualizarEntrega(v.id, { status: 'entregado', deliveredAt: llegada, failureReason: null, courier: 'Pedro' }));
      expect(r!.delivery).toEqual({
        zoneId: ZONA,
        zoneName: 'Laureles',
        address: 'Calle 1',
        phone: '300',
        status: 'entregado',
        courier: 'Pedro',
        deliveredAt: llegada,
      });
      expect(r!.delivery!.deliveredAt).toBeInstanceOf(Date);
      expect(r!.total).toBe(3000);
      expect(r!.lines).toEqual(v.lines);
      expect(r!.updatedAt!.getTime()).toBeGreaterThanOrEqual(v.updatedAt!.getTime());
      // Quitar fechas: dispatchedAt/deliveredAt a null desaparecen del bloque.
      const r2 = await enA(() => repo.actualizarEntrega(v.id, { status: 'en_camino', deliveredAt: null, dispatchedAt: new Date('2026-12-01T10:10:00Z') }));
      expect(r2!.delivery).not.toHaveProperty('deliveredAt');
      expect(r2!.delivery!.dispatchedAt).toEqual(new Date('2026-12-01T10:10:00Z'));
    });

    it('una venta sin bloque delivery, o inexistente, da null', async () => {
      const sinEntrega = await sembrar({ orderType: 'mostrador', delivery: undefined, deliveryFee: 0 }, '2026-12-01T10:00:00Z');
      expect(await enA(() => repo.actualizarEntrega(sinEntrega.id, { status: 'entregado' }))).toBeNull();
      expect(await enA(() => repo.actualizarEntrega(nuevoId(), { status: 'entregado' }))).toBeNull();
    });

    it('dos cambios a la vez sobre campos distintos del bloque no se pisan', async () => {
      const v = await sembrar({}, '2026-12-01T10:00:00Z');
      await Promise.all([
        enA(() => repo.actualizarEntrega(v.id, { status: 'en_camino' })),
        enA(() => repo.actualizarEntrega(v.id, { status: 'en_camino', courier: 'Ana' })),
        enA(() => repo.actualizarEntrega(v.id, { status: 'en_camino', dispatchedAt: new Date('2026-12-01T11:00:00Z') })),
      ]);
      const r = await enA(() => repo.buscarVenta(v.id));
      expect(r!.delivery).toMatchObject({ status: 'en_camino', courier: 'Ana', address: 'Calle 1', zoneId: ZONA });
      expect(r!.delivery!.dispatchedAt).toEqual(new Date('2026-12-01T11:00:00Z'));
    });
  });

  it('buscarVenta devuelve la venta entera; un id inválido o inexistente da null', async () => {
    const v = await sembrar({}, '2026-12-01T10:00:00Z');
    expect(await enA(() => repo.buscarVenta(v.id))).toEqual(await enA(() => ventas.buscarPorId(v.id)));
    await enA(async () => {
      expect(await repo.buscarVenta('x')).toBeNull();
      expect(await repo.buscarVenta(nuevoId())).toBeNull();
      expect(await repo.actualizarEntrega('x', { status: 'fallido' })).toBeNull();
    });
  });

  it('aislamiento: la empresa B no ve ni modifica los domicilios de A', async () => {
    const v = await sembrar({}, '2026-12-01T10:00:00Z');
    expect(await enB(() => repo.listarDelRango(rango, 500))).toEqual([]);
    expect(await enB(() => repo.buscarVenta(v.id))).toBeNull();
    expect(await enB(() => repo.actualizarEntrega(v.id, { status: 'entregado' }))).toBeNull();
    expect((await enA(() => repo.buscarVenta(v.id)))!.delivery!.status).toBe('pendiente');
  });
});
