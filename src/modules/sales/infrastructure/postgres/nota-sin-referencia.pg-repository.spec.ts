import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import { NotaSinReferenciaPgRepository } from './nota-sin-referencia.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = 'cccccccccccccccccccccccc';
const CLI = 'dddddddddddddddddddddddd';
const V1 = 'eeeeeeeeeeeeeeeeeeeeeeee';
const V2 = 'ffffffffffffffffffffffff';
const nota = (o: Record<string, unknown> = {}) =>
  ({
    sedeId: SEDE,
    customerId: CLI,
    docNumber: 'NC-1',
    concepto: '4',
    desde: '2026-10-01',
    hasta: '2026-10-31',
    amount: 5000,
    refundMethod: 'cash',
    reason: 'descuento',
    idempotencyKey: 'k1',
    estado: 'en_curso',
    procesandoHasta: null,
    userId: 'u1',
    userEmail: 'a@b.co',
    ...o,
  }) as never;

describe('NotaSinReferenciaPgRepository', () => {
  let base: BasePrueba;
  let repo: NotaSinReferenciaPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    repo = new NotaSinReferenciaPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it('crear: forma de Mongo con defaults; llave repetida → ClaveDuplicadaError', async () => {
    const n = await en(A, () => repo.crear(nota()));
    expect(n).toMatchObject({ amount: 5000, iva: 0, inc: 0, abonoCartera: 0, cajaHecha: false, asientoHecho: false, carteraHecha: false, asignaciones: [], procesandoHasta: null });
    expect(n._id).toBe(n.id);
    for (const k of ['notaFiscal', 'customerName', 'businessId', 'seq']) expect(n).not.toHaveProperty(k);
    const err = await en(A, () => repo.crear(nota())).catch((e) => e);
    expect(err).toBeInstanceOf(ClaveDuplicadaError);
    expect((err as ClaveDuplicadaError).restriccion).toBe('llave_de_nota');
    expect((await en(A, () => repo.buscarPorLlave('k1')))?.id).toBe(n.id);
    expect(await en(A, () => repo.buscarPorId('no-es-id'))).toBeNull();
  });

  it('actualizar: asignaciones se reemplazan enteras; se busca por venta; undefined quita el campo', async () => {
    const n = await en(A, () => repo.crear(nota({ customerName: 'Ana' })));
    const asig = [
      { saleId: V1, productId: 'p1', amount: 3000, tax: 0 },
      { saleId: V2, productId: 'p2', amount: 2000, tax: 0 },
    ];
    await en(A, () => repo.actualizar(n.id, { asignaciones: asig, iva: 10, customerName: undefined } as never));
    const r = (await en(A, () => repo.buscarPorId(n.id)))!;
    expect(r.asignaciones).toEqual(asig);
    expect(r.iva).toBe(10);
    expect(r).not.toHaveProperty('customerName');
    expect((await en(A, () => repo.listarConAsignacionA(V2))).map((x) => x.id)).toEqual([n.id]);
    await en(A, () => repo.actualizar(n.id, { asignaciones: [asig[0]!] }));
    expect(await en(A, () => repo.listarConAsignacionA(V2))).toEqual([]);
    expect((await en(A, () => repo.buscarPorId(n.id)))!.asignaciones).toHaveLength(1);
  });

  it('turno, varadas y listado de sede', async () => {
    const n = await en(A, () => repo.crear(nota()));
    const ahora = new Date('2026-10-01T10:00:00Z');
    const hasta = new Date('2026-10-01T10:02:00Z');
    expect((await en(A, () => repo.tomarTurno(n.id, hasta, ahora)))?.procesandoHasta).toEqual(hasta);
    expect(await en(A, () => repo.tomarTurno(n.id, hasta, ahora))).toBeNull();
    await en(A, () => repo.soltarTurno(n.id, new Date(0)));
    expect((await en(A, () => repo.buscarPorId(n.id)))?.procesandoHasta).toEqual(hasta);
    await en(A, () => repo.soltarTurno(n.id, hasta));
    expect(await en(A, () => repo.listarVaradas(new Date(Date.now() + 60_000), new Date(), 10))).toHaveLength(1);
    const n2 = await en(A, () => repo.crear(nota({ idempotencyKey: 'k2' })));
    expect((await en(A, () => repo.listarDeSede(SEDE, 10))).map((x) => x.id)).toEqual([n2.id, n.id]);
    await en(A, () => repo.actualizar(n.id, { estado: 'completa' }));
    expect(await en(A, () => repo.tomarTurno(n.id, hasta, ahora))).toBeNull();
    await en(A, () => repo.eliminar(n.id));
    expect(await en(A, () => repo.buscarPorId(n.id))).toBeNull();
  });

  it('aislamiento: B no ve ni modifica las notas de A; misma llave en otra empresa no choca', async () => {
    const n = await en(A, () => repo.crear(nota()));
    await en(A, () => repo.actualizar(n.id, { asignaciones: [{ saleId: V1, productId: 'p', amount: 1, tax: 0 }] }));
    expect(await en(B, () => repo.buscarPorId(n.id))).toBeNull();
    expect(await en(B, () => repo.buscarPorLlave('k1'))).toBeNull();
    expect(await en(B, () => repo.listarConAsignacionA(V1))).toEqual([]);
    await en(B, () => repo.actualizar(n.id, { asignaciones: [] }));
    await en(B, () => repo.eliminar(n.id));
    expect((await en(A, () => repo.buscarPorId(n.id)))!.asignaciones).toHaveLength(1);
    await en(B, () => repo.crear(nota()));
  });

  it('un campo de texto obligatorio en blanco se rechaza como en Mongoose', async () => {
    for (const campo of ['docNumber', 'desde', 'hasta', 'reason', 'idempotencyKey', 'userId', 'userEmail']) {
      const err = await en(A, () => repo.crear(nota({ [campo]: '' }))).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(ClaveDuplicadaError);
    }
  });
});
