import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import { ConflictoOfflinePgRepository } from './conflicto-offline.pg-repository';
import { ReclamoOfflinePgRepository } from './reclamo-offline.pg-repository';
import { ReservaOfflinePgRepository } from './reserva-offline.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SEDE = 'cccccccccccccccccccccccc';
const CAJA = 'dddddddddddddddddddddddd';

describe('Registros del modo sin conexión (Postgres)', () => {
  let base: BasePrueba;
  let reservas: ReservaOfflinePgRepository;
  let reclamos: ReclamoOfflinePgRepository;
  let conflictos: ConflictoOfflinePgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    reservas = new ReservaOfflinePgRepository(base.servicio);
    reclamos = new ReclamoOfflinePgRepository(base.servicio);
    conflictos = new ConflictoOfflinePgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const reserva = (o: Record<string, unknown> = {}) => ({
    sedeId: SEDE,
    cajaSessionId: CAJA,
    userId: 'u1',
    userEmail: 'a@b.co',
    deviceId: ' dev1 ',
    prefix: 'FVC-',
    from: 1,
    to: 50,
    ...o,
  });

  it('reserva: crea con la misma forma, busca por id y sede, y lista las recientes primero', async () => {
    const r1 = await en(A, () => reservas.crear(reserva()));
    const r2 = await en(A, () => reservas.crear(reserva({ from: 51, to: 100 })));
    expect(r1).toMatchObject({ sedeId: SEDE, cajaSessionId: CAJA, deviceId: 'dev1', from: 1, to: 50 });
    expect(r1._id).toBe(r1.id);
    expect(r1.id).toMatch(/^[0-9a-f]{24}$/);
    expect(r1).not.toHaveProperty('businessId');
    expect(r1).not.toHaveProperty('seq');
    expect((await en(A, () => reservas.buscar(r1.id, SEDE)))?.id).toBe(r1.id);
    expect(await en(A, () => reservas.buscar(r1.id, 'eeeeeeeeeeeeeeeeeeeeeeee'))).toBeNull();
    expect(await en(A, () => reservas.buscar('no-es-id', SEDE))).toBeNull();
    expect((await en(A, () => reservas.listarDeSede(SEDE, 10))).map((x) => x.id)).toEqual([r2.id, r1.id]);
    expect(await en(A, () => reservas.listarDeSede(SEDE, 1))).toHaveLength(1);
  });

  it('reclamo: el choque por número y por UUID se distinguen', async () => {
    const datos = { id: 'uuid-1', sedeId: SEDE, saleNumber: 'FVC-000001', reservationId: CAJA, userId: 'u1' };
    await en(A, () => reclamos.tomar(datos));
    const num = await en(A, () => reclamos.tomar({ ...datos, id: 'uuid-2' })).catch((e) => e);
    expect(num).toBeInstanceOf(ClaveDuplicadaError);
    expect((num as ClaveDuplicadaError).restriccion).toBe('candado_offline_numero');
    const uuid = await en(A, () => reclamos.tomar({ ...datos, saleNumber: 'FVC-000002' })).catch((e) => e);
    expect((uuid as ClaveDuplicadaError).restriccion).toBe('candado_offline_uuid');
  });

  it('reclamo: hecho, hechos por reserva, soltar solo en proceso y eliminar', async () => {
    const datos = { sedeId: SEDE, reservationId: CAJA, userId: 'u1' };
    await en(A, () => reclamos.tomar({ ...datos, id: 'u1', saleNumber: 'FVC-000001' }));
    await en(A, () => reclamos.tomar({ ...datos, id: 'u2', saleNumber: 'FVC-000002' }));
    await en(A, () => reclamos.marcarHecho('u1', SEDE));
    const hechos = await en(A, () => reclamos.listarHechosDeReservas([CAJA]));
    expect(hechos.map((h) => h.id)).toEqual(['u1']);
    expect(hechos[0]).toMatchObject({ status: 'done', saleId: SEDE });
    expect(await en(A, () => reclamos.listarHechosDeReservas([]))).toEqual([]);
    await en(A, () => reclamos.soltarEnProceso('u1')); // ya hecho: no se borra
    await en(A, () => reclamos.soltarEnProceso('u2'));
    expect(await en(A, () => reclamos.buscarPorId('u1'))).not.toBeNull();
    expect(await en(A, () => reclamos.buscarPorId('u2'))).toBeNull();
    await en(A, () => reclamos.eliminar('u1'));
    expect(await en(A, () => reclamos.buscarPorId('u1'))).toBeNull();
  });

  it('conflicto: guardar abierto es upsert; resolver lo cierra', async () => {
    const datos = {
      sedeId: SEDE,
      saleNumber: 'FVC-000009',
      reason: 'SIN_STOCK',
      message: 'm',
      userId: 'u1',
      payload: { total: 1000 },
    };
    await en(A, () => conflictos.guardarAbierto('off-1', datos));
    await en(A, () => conflictos.guardarAbierto('off-1', { ...datos, message: 'm2', expectedGrandTotal: 500 }));
    const c = await en(A, () => conflictos.buscarAbierto('off-1'));
    expect(c).toMatchObject({ id: 'off-1', _id: 'off-1', message: 'm2', status: 'abierto', expectedGrandTotal: 500 });
    expect(c!.payload).toEqual({ total: 1000 });
    expect(await en(A, () => conflictos.listarAbiertos(SEDE, 10))).toHaveLength(1);
    const en1 = new Date('2026-10-01T00:00:00Z');
    await en(A, () => conflictos.resolver('off-1', CAJA, 'u9', en1));
    expect(await en(A, () => conflictos.buscarAbierto('off-1'))).toBeNull();
    expect(await en(A, () => conflictos.buscarPorId('off-1'))).toMatchObject({
      status: 'resuelto',
      saleId: CAJA,
      resolvedById: 'u9',
      resolvedAt: en1,
    });
  });

  it('aislamiento: la empresa B no ve ni modifica lo de A', async () => {
    const r = await en(A, () => reservas.crear(reserva()));
    await en(A, () => reclamos.tomar({ id: 'u1', sedeId: SEDE, saleNumber: 'FVC-000001', reservationId: CAJA, userId: 'u1' }));
    await en(A, () =>
      conflictos.guardarAbierto('off-1', { sedeId: SEDE, saleNumber: 'n', reason: 'r', message: 'm', userId: 'u', payload: {} }),
    );
    expect(await en(B, () => reservas.buscar(r.id, SEDE))).toBeNull();
    expect(await en(B, () => reservas.listarDeSede(SEDE, 10))).toEqual([]);
    expect(await en(B, () => reclamos.buscarPorId('u1'))).toBeNull();
    await en(B, () => reclamos.eliminar('u1'));
    await en(B, () => reclamos.marcarHecho('u1', SEDE));
    expect((await en(A, () => reclamos.buscarPorId('u1')))?.status).toBe('processing');
    expect(await en(B, () => conflictos.buscarPorId('off-1'))).toBeNull();
    await en(B, () => conflictos.resolver('off-1', CAJA, 'x', new Date()));
    expect(await en(A, () => conflictos.buscarAbierto('off-1'))).not.toBeNull();
    // El mismo número en otra empresa no choca.
    await en(B, () => reclamos.tomar({ id: 'u9', sedeId: SEDE, saleNumber: 'FVC-000001', reservationId: CAJA, userId: 'u' }));
  });

  it('el mismo UUID de terminal en dos empresas no choca (llave por empresa)', async () => {
    const reclamo = { id: 'uuid-comun', sedeId: SEDE, saleNumber: 'FVC-000001', reservationId: CAJA, userId: 'u' };
    await en(A, () => reclamos.tomar(reclamo));
    await expect(en(B, () => reclamos.tomar(reclamo))).resolves.not.toThrow();
    const conflicto = { sedeId: SEDE, saleNumber: 'n', reason: 'r', message: 'm', userId: 'u', payload: {} };
    await en(A, () => conflictos.guardarAbierto('off-comun', conflicto));
    await expect(en(B, () => conflictos.guardarAbierto('off-comun', conflicto))).resolves.not.toThrow();
  });

  it('un número, un usuario o un terminal en blanco se rechaza como en Mongoose', async () => {
    for (const campo of ['userId', 'userEmail', 'deviceId', 'prefix']) {
      await expect(en(A, () => reservas.crear(reserva({ [campo]: '' })))).rejects.toBeInstanceOf(Error);
    }
    const datos = { id: 'uuid-9', sedeId: SEDE, saleNumber: 'FVC-000009', reservationId: CAJA, userId: 'u1' };
    await expect(en(A, () => reclamos.tomar({ ...datos, saleNumber: '' }))).rejects.toBeInstanceOf(Error);
    await expect(en(A, () => reclamos.tomar({ ...datos, userId: '' }))).rejects.toBeInstanceOf(Error);
  });
});
