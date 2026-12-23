import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import { DevolucionPgRepository } from './devolucion.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = 'cccccccccccccccccccccccc';
const SEDE2 = 'eeeeeeeeeeeeeeeeeeeeeeee';
const V1 = 'dddddddddddddddddddddddd';
const V2 = 'ffffffffffffffffffffffff';
const dev = (o: Record<string, unknown> = {}) =>
  ({
    saleId: V1,
    saleNumber: 'FV-1',
    sedeId: SEDE,
    lines: [{ productId: V2, sku: 'S1', name: 'Café', qty: 1, refund: 3000, refundTax: 0 }],
    components: [],
    reason: 'defecto',
    restock: 'none',
    wasteRecorded: false,
    refundMethod: 'cash',
    refundTotal: 3000,
    refundTax: 0,
    tipRefund: 0,
    abonoCartera: 0,
    aSaldoFavor: 0,
    userId: 'u1',
    userEmail: 'a@b.co',
    estado: 'en_curso',
    procesandoHasta: null,
    ...o,
  }) as never;

describe('DevolucionPgRepository', () => {
  let base: BasePrueba;
  let repo: DevolucionPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new DevolucionPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('crear: forma de Mongo; llave repetida → ClaveDuplicadaError; sin llave no choca', async () => {
    const d = await en(A, () => repo.crear(dev({ idempotencyKey: 'k1' })));
    expect(d).toMatchObject({ saleId: V1, estado: 'en_curso', procesandoHasta: null, refundTotal: 3000, idempotencyKey: 'k1' });
    expect(d.lines).toEqual([{ productId: V2, sku: 'S1', name: 'Café', qty: 1, refund: 3000, refundTax: 0 }]);
    expect(d._id).toBe(d.id);
    for (const k of ['kind', 'concepto', 'note', 'customerId', 'notaFiscal', 'businessId', 'seq']) expect(d).not.toHaveProperty(k);
    const err = await en(A, () => repo.crear(dev({ idempotencyKey: 'k1' }))).catch((e) => e);
    expect(err).toBeInstanceOf(ClaveDuplicadaError);
    expect((err as ClaveDuplicadaError).restriccion).toBe('llave_de_devolucion');
    await en(A, () => repo.crear(dev()));
    await en(A, () => repo.crear(dev()));
    expect(await en(A, () => repo.contarDeVenta(V1))).toBe(3);
    expect((await en(A, () => repo.buscarPorLlave(V1, 'k1')))?.id).toBe(d.id);
    expect(await en(A, () => repo.buscarPorLlave(V2, 'k1'))).toBeNull();
    expect(await en(A, () => repo.buscarPorId('no-es-id'))).toBeNull();
  });

  it('listarDeVenta recientes primero; todasDeVenta; eliminar', async () => {
    const d1 = await en(A, () => repo.crear(dev()));
    const d2 = await en(A, () => repo.crear(dev()));
    expect((await en(A, () => repo.listarDeVenta(V1))).map((x) => x.id)).toEqual([d2.id, d1.id]);
    expect(await en(A, () => repo.todasDeVenta(V1))).toHaveLength(2);
    await en(A, () => repo.eliminar(d1.id));
    expect(await en(A, () => repo.contarDeVenta(V1))).toBe(1);
  });

  it('turno: se toma con condición y se suelta solo si sigue siendo el propio', async () => {
    const d = await en(A, () => repo.crear(dev()));
    const ahora = new Date('2026-10-01T10:00:00Z');
    const hasta = new Date('2026-10-01T10:02:00Z');
    expect((await en(A, () => repo.tomarTurno(d.id, hasta, ahora)))?.procesandoHasta).toEqual(hasta);
    expect(await en(A, () => repo.tomarTurno(d.id, hasta, ahora))).toBeNull();
    // Vencido: otro lo puede tomar.
    const despues = new Date('2026-10-01T10:05:00Z');
    expect(await en(A, () => repo.tomarTurno(d.id, new Date('2026-10-01T10:07:00Z'), despues))).not.toBeNull();
    await en(A, () => repo.soltarTurno(d.id, hasta)); // no es el propio
    expect((await en(A, () => repo.buscarPorId(d.id)))?.procesandoHasta).not.toBeNull();
    await en(A, () => repo.soltarTurno(d.id, new Date('2026-10-01T10:07:00Z')));
    expect((await en(A, () => repo.buscarPorId(d.id)))?.procesandoHasta).toBeNull();
    // Una completa no se toma.
    await en(A, () => repo.actualizar(d.id, { estado: 'completa' }));
    expect(await en(A, () => repo.tomarTurno(d.id, hasta, ahora))).toBeNull();
  });

  it('actualizar: undefined quita el campo', async () => {
    const d = await en(A, () => repo.crear(dev({ carteraHecha: true })));
    await en(A, () => repo.actualizar(d.id, { carteraHecha: undefined, cajaHecha: true, notaFiscal: { estado: 'emitida' } }));
    const r = (await en(A, () => repo.buscarPorId(d.id)))!;
    expect(r).not.toHaveProperty('carteraHecha');
    expect(r).toMatchObject({ cajaHecha: true, notaFiscal: { estado: 'emitida' } });
  });

  it('listarAbiertas filtra por sedes y pagina; varadas por antigüedad y turno', async () => {
    for (let i = 0; i < 3; i++) await en(A, () => repo.crear(dev()));
    await en(A, () => repo.crear(dev({ sedeId: SEDE2, estado: 'pendiente_caja' })));
    await en(A, () => repo.crear(dev({ estado: 'completa' })));
    const p1 = await en(A, () => repo.listarAbiertas([SEDE], 1, 2));
    expect(p1.total).toBe(3);
    expect(p1.items).toHaveLength(2);
    expect((await en(A, () => repo.listarAbiertas([SEDE], 2, 2))).items).toHaveLength(1);
    expect((await en(A, () => repo.listarAbiertas(null, 1, 10))).total).toBe(4);
    expect((await en(A, () => repo.listarAbiertas([], 1, 10))).total).toBe(0);
    const futuro = new Date(Date.now() + 60_000);
    expect(await en(A, () => repo.listarVaradas(futuro, new Date(), 10))).toHaveLength(3);
    expect(await en(A, () => repo.listarVaradas(new Date(0), new Date(), 10))).toEqual([]);
  });

  it('contarSinNotaPorVenta y listarSinNota respetan el estado de la nota fiscal', async () => {
    await en(A, () => repo.crear(dev())); // sin nota
    await en(A, () => repo.crear(dev({ notaFiscal: { estado: 'emitida' } })));
    await en(A, () => repo.crear(dev({ notaFiscal: { estado: 'sin_nota' } })));
    await en(A, () => repo.crear(dev({ notaFiscal: { estado: 'pendiente' } })));
    await en(A, () => repo.crear(dev({ saleId: V2 })));
    const m = await en(A, () => repo.contarSinNotaPorVenta([V1, V2]));
    expect(m.get(V1)).toBe(2);
    expect(m.get(V2)).toBe(1);
    expect((await en(A, () => repo.contarSinNotaPorVenta([]))).size).toBe(0);
    // «Sin nota» incluye `sin_nota` (solo la emitida la excluye).
    expect(await en(A, () => repo.listarSinNota(V1))).toHaveLength(3);
  });

  it('aislamiento: B no ve ni modifica las devoluciones de A; misma llave en otra empresa no choca', async () => {
    const d = await en(A, () => repo.crear(dev({ idempotencyKey: 'k1' })));
    expect(await en(B, () => repo.buscarPorId(d.id))).toBeNull();
    expect(await en(B, () => repo.listarDeVenta(V1))).toEqual([]);
    expect(await en(B, () => repo.tomarTurno(d.id, new Date(), new Date()))).toBeNull();
    await en(B, () => repo.actualizar(d.id, { estado: 'completa' }));
    await en(B, () => repo.eliminar(d.id));
    expect((await en(A, () => repo.buscarPorId(d.id)))?.estado).toBe('en_curso');
    expect((await en(B, () => repo.listarAbiertas(null, 1, 10))).total).toBe(0);
    await en(B, () => repo.crear(dev({ idempotencyKey: 'k1' })));
  });

  it('un número de venta o un usuario en blanco se rechaza como en Mongoose', async () => {
    for (const campo of ['saleNumber', 'userId', 'userEmail']) {
      await expect(en(A, () => repo.crear(dev({ [campo]: '' })))).rejects.toBeInstanceOf(Error);
    }
  });
});
