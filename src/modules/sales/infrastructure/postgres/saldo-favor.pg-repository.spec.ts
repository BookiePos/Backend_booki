import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import { SaldoFavorClientePgRepository, SaldoFavorMovimientoPgRepository } from './saldo-favor.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const CLI = 'cccccccccccccccccccccccc';
const CLI2 = 'dddddddddddddddddddddddd';
const M1 = '111111111111111111111111';
const M2 = '222222222222222222222222';
const M3 = '333333333333333333333333';

describe('Saldo a favor (Postgres)', () => {
  let base: BasePrueba;
  let clientes: SaldoFavorClientePgRepository;
  let movs: SaldoFavorMovimientoPgRepository;
  const en = <T>(e: string, fn: () => Promise<T>) => TenantContext.run({ businessId: e, dbName: dbNameForBusiness(e) }, fn);

  beforeAll(async () => {
    base = await basePrueba();
    clientes = new SaldoFavorClientePgRepository(base.servicio);
    movs = new SaldoFavorMovimientoPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const mov = (o: Record<string, unknown> = {}) =>
    ({ customerId: CLI, tipo: 'abono', amount: 1000, sourceType: 'return', sourceId: 'r1', fecha: '2026-10-01', aplicado: false, ...o }) as never;

  it('cliente: sumar crea la fila con la marca y el nombre; otra marca suma; la misma marca es ClaveDuplicadaError', async () => {
    await en(A, () => clientes.sumar(CLI, M1, 1000, 'Ana'));
    await en(A, () => clientes.sumar(CLI, M2, 500));
    const c = (await en(A, () => clientes.buscarPorCliente(CLI)))!;
    expect(c).toMatchObject({ customerId: CLI, saldo: 1500, customerName: 'Ana', aplicados: [M1, M2] });
    expect(c._id).toBe(c.id);
    expect(c).not.toHaveProperty('businessId');
    const err = await en(A, () => clientes.sumar(CLI, M1, 500)).catch((e) => e);
    expect(err).toBeInstanceOf(ClaveDuplicadaError);
    expect((err as ClaveDuplicadaError).restriccion).toBe('saldo_del_cliente');
    expect((await en(A, () => clientes.buscarPorCliente(CLI)))!.saldo).toBe(1500);
    expect(await en(A, () => clientes.buscarPorCliente('no-es-id'))).toBeNull();
  });

  it('cliente: descontar exige saldo suficiente y marca nueva, en la misma escritura', async () => {
    await en(A, () => clientes.sumar(CLI, M1, 1000));
    expect(await en(A, () => clientes.descontar(CLI, M2, 400))).toBe(true);
    expect(await en(A, () => clientes.descontar(CLI, M2, 100))).toBe(false); // ya marcado
    expect(await en(A, () => clientes.descontar(CLI, M3, 601))).toBe(false); // no alcanza
    expect(await en(A, () => clientes.descontar(CLI2, M3, 1))).toBe(false); // sin fila
    expect(await en(A, () => clientes.descontar(CLI, M3, 600))).toBe(true);
    expect((await en(A, () => clientes.buscarPorCliente(CLI)))!.saldo).toBe(0);
  });

  it('cliente: descontar concurrente no deja el saldo negativo', async () => {
    await en(A, () => clientes.sumar(CLI, M1, 1000));
    const r = await en(A, () => Promise.all([clientes.descontar(CLI, M2, 700), clientes.descontar(CLI, M3, 700)]));
    expect(r.filter(Boolean)).toHaveLength(1);
    expect((await en(A, () => clientes.buscarPorCliente(CLI)))!.saldo).toBe(300);
  });

  it('cliente: estaMarcado, deshacer, listarConMarcas, quitarMarcas y listar por saldo', async () => {
    await en(A, () => clientes.sumar(CLI, M1, 1000));
    await en(A, () => clientes.sumar(CLI2, M2, 5000));
    expect(await en(A, () => clientes.estaMarcado(CLI, M1))).toBe(true);
    expect(await en(A, () => clientes.estaMarcado(CLI, M2))).toBe(false);
    expect((await en(A, () => clientes.listar())).map((c) => c.customerId)).toEqual([CLI2, CLI]);
    await en(A, () => clientes.deshacer(CLI, M1, -1000));
    const c = (await en(A, () => clientes.buscarPorCliente(CLI)))!;
    expect(c.saldo).toBe(0);
    expect(c.aplicados).toEqual([]);
    expect(await en(A, () => clientes.listarConMarcas(10))).toHaveLength(1);
    await en(A, () => clientes.deshacer(CLI, M3, 99)); // sin la marca: no hace nada
    expect((await en(A, () => clientes.buscarPorCliente(CLI)))!.saldo).toBe(0);
    const c2 = (await en(A, () => clientes.buscarPorCliente(CLI2)))!;
    await en(A, () => clientes.quitarMarcas(c2.id, [M2, M3]));
    expect((await en(A, () => clientes.buscarPorCliente(CLI2)))!.aplicados).toEqual([]);
    expect(await en(A, () => clientes.listarConMarcas(10))).toEqual([]);
  });

  it('movimientos: reservar es idempotente por (origen, tipo); neto resta consumos', async () => {
    const m = await en(A, () => movs.reservar(mov()));
    expect(m).toMatchObject({ customerId: CLI, tipo: 'abono', amount: 1000, aplicado: false });
    expect(m!._id).toBe(m!.id);
    expect(await en(A, () => movs.reservar(mov()))).toBeNull();
    expect(await en(A, () => movs.reservar(mov({ tipo: 'consumo', amount: 300 })))).not.toBeNull();
    const sinCliente = await en(A, () => movs.reservar(mov({ customerId: null, sourceId: 'r2' })));
    expect(sinCliente!.customerId).toBeNull();
    expect((await en(A, () => movs.buscarPorOrigen('return', 'r1', 'abono')))?.id).toBe(m!.id);
    expect(await en(A, () => movs.buscarPorOrigen('return', 'r9', 'abono'))).toBeNull();
    const neto = await en(A, () => movs.netoPorCliente());
    expect(neto.find((n) => n.customerId === CLI)?.neto).toBe(700);
    expect(neto.find((n) => n.customerId === null)?.neto).toBe(1000);
  });

  it('movimientos: sin aplicar, confirmar, confirmados antes de y eliminar', async () => {
    const m1 = (await en(A, () => movs.reservar(mov())))!;
    const m2 = (await en(A, () => movs.reservar(mov({ sourceId: 'r2' }))))!;
    await en(A, () => movs.reservar(mov({ sourceId: 'r3', customerId: null })));
    const futuro = new Date(Date.now() + 60_000);
    expect((await en(A, () => movs.listarSinAplicar(futuro, 10))).map((x) => x.id)).toEqual([m1.id, m2.id]);
    await en(A, () => movs.confirmar(m1.id));
    expect((await en(A, () => movs.listarSinAplicar(futuro, 10))).map((x) => x.id)).toEqual([m2.id]);
    const conf = await en(A, () => movs.listarConfirmadosAntesDe([m1.id, m2.id], futuro));
    expect(conf).toEqual([{ id: m1.id, _id: m1.id }]);
    expect(await en(A, () => movs.listarConfirmadosAntesDe([], futuro))).toEqual([]);
    await en(A, () => movs.eliminar(m2.id));
    expect(await en(A, () => movs.buscarPorOrigen('return', 'r2', 'abono'))).toBeNull();
  });

  it('aislamiento: B no ve ni toca el saldo ni los movimientos de A', async () => {
    await en(A, () => clientes.sumar(CLI, M1, 1000));
    const m = (await en(A, () => movs.reservar(mov())))!;
    expect(await en(B, () => clientes.buscarPorCliente(CLI))).toBeNull();
    expect(await en(B, () => clientes.descontar(CLI, M2, 10))).toBe(false);
    expect(await en(B, () => clientes.estaMarcado(CLI, M1))).toBe(false);
    await en(B, () => clientes.deshacer(CLI, M1, -1000));
    expect(await en(B, () => clientes.listar())).toEqual([]);
    expect(await en(B, () => movs.buscarPorOrigen('return', 'r1', 'abono'))).toBeNull();
    await en(B, () => movs.confirmar(m.id));
    await en(B, () => movs.eliminar(m.id));
    expect((await en(A, () => clientes.buscarPorCliente(CLI)))!.saldo).toBe(1000);
    expect((await en(A, () => movs.buscarPorOrigen('return', 'r1', 'abono')))?.aplicado).toBe(false);
    // El mismo origen en otra empresa no choca, ni el mismo cliente.
    expect(await en(B, () => movs.reservar(mov()))).not.toBeNull();
    await en(B, () => clientes.sumar(CLI, M1, 5));
  });

  it('un origen o una fecha en blanco se rechaza como en Mongoose', async () => {
    for (const campo of ['sourceType', 'sourceId', 'fecha']) {
      await expect(en(A, () => movs.reservar(mov({ [campo]: '' })))).rejects.toBeInstanceOf(Error);
    }
  });
});
