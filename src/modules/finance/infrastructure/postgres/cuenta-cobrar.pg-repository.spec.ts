import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { nuevoId } from '../../../../shared/db/ids';
import { dbNameForBusiness, TenantContext } from '../../../../shared/tenancy/tenant-context';
import { basePrueba, type BasePrueba } from '../../../../shared/db/testing/base-prueba.test';
import { CuentaCobrarPgRepository } from './cuenta-cobrar.pg-repository';

const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const en = <T>(empresa: string, fn: () => Promise<T>) =>
  TenantContext.run({ businessId: empresa, dbName: dbNameForBusiness(empresa) }, fn);
const enA = <T>(fn: () => Promise<T>) => en(A, fn);
const enB = <T>(fn: () => Promise<T>) => en(B, fn);
const SEDE = '111111111111111111111111';
const SEDE2 = '222222222222222222222222';

describe('CuentaCobrarPgRepository', () => {
  let base: BasePrueba;
  let repo: CuentaCobrarPgRepository;
  const abono = { date: '2026-10-01', amount: 200_000, method: 'cash' as const, userEmail: 'a@b.co' };
  const CLIENTE = '555555555555555555555555';
  const VENTA = '666666666666666666666666';

  beforeAll(async () => {
    base = await basePrueba();
    repo = new CuentaCobrarPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nueva = (extra: Partial<Parameters<CuentaCobrarPgRepository['crear']>[0]> = {}) => ({
    sedeId: SEDE,
    customerId: CLIENTE,
    customerName: 'Cliente',
    issueDate: '2026-09-01',
    dueDate: '2026-10-10',
    amount: 500_000,
    paidAmount: 0,
    status: 'open' as const,
    payments: [],
    createdByEmail: 'a@b.co',
    ...extra,
  });
  const ajuste = (returnId: string, amount = 3_000) => ({ date: '2026-11-30', amount, returnId, motivo: 'm', userEmail: 'a@b.c' });

  it('crear devuelve ids como texto, alias _id, saleId null y los abonos y descuentos vacíos', async () => {
    const c = await enA(() => repo.crear(nueva()));
    expect(c.id).toMatch(/^[0-9a-f]{24}$/);
    expect(c._id).toBe(c.id);
    expect([c.sedeId, c.customerId]).toEqual([SEDE, CLIENTE]);
    expect(c.saleId).toBeNull();
    expect(c.payments).toEqual([]);
    expect(c.ajustes).toEqual([]);
    const venta = await enA(() => repo.crear(nueva({ saleId: VENTA, ajustes: [ajuste('r0')] })));
    expect(venta.saleId).toBe(VENTA);
    expect(venta.ajustes).toEqual([ajuste('r0')]);
  });

  it('el abono es un update atómico condicionado a lo leído: suma el saldo, agrega el abono y fija el estado', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      const r = await repo.abonar(c.id, { paidAmountLeido: 0, abono, estado: 'partial' });
      expect(r).toMatchObject({ id: c.id, paidAmount: 200_000, status: 'partial' });
      expect(r!.payments).toEqual([abono]);
      const r2 = await repo.abonar(c.id, { paidAmountLeido: 200_000, abono: { ...abono, amount: 300_000 }, estado: 'paid' });
      expect(r2).toMatchObject({ paidAmount: 500_000, status: 'paid' });
      expect(r2!.payments.map((p) => p.amount)).toEqual([200_000, 300_000]);
    });
  });

  it('si la condición no casa (anulada o abono concurrente) devuelve null; un id inválido no consulta', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      await repo.abonar(c.id, { paidAmountLeido: 0, abono, estado: 'partial' });
      expect(await repo.abonar(c.id, { paidAmountLeido: 0, abono, estado: 'partial' })).toBeNull();
      const anulada = await repo.crear(nueva({ status: 'void' }));
      expect(await repo.abonar(anulada.id, { paidAmountLeido: 0, abono, estado: 'partial' })).toBeNull();
      expect(await repo.abonar('no-es-id', { paidAmountLeido: 0, abono, estado: 'partial' })).toBeNull();
      expect(await repo.buscarPorId('no-es-id')).toBeNull();
      expect((await repo.buscarPorId(c.id))!.payments).toHaveLength(1);
    });
  });

  it('dos abonos a la vez con la misma lectura: solo uno gana (no se cobra de más)', async () => {
    const c = await enA(() => repo.crear(nueva()));
    const intento = () => enA(() => repo.abonar(c.id, { paidAmountLeido: 0, abono, estado: 'partial' }));
    const resultados = await Promise.all([intento(), intento(), intento()]);
    expect(resultados.filter((r) => r !== null)).toHaveLength(1);
    expect(await enA(() => repo.buscarPorId(c.id))).toMatchObject({ paidAmount: 200_000 });
  });

  it('las búsquedas por venta y por cliente filtran por esos ids', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva({ saleId: VENTA, dueDate: '2026-12-01' }));
      const otra = await repo.crear(nueva({ dueDate: '2026-10-01', issueDate: '2026-09-05' }));
      const mismaFecha = await repo.crear(nueva({ dueDate: '2026-10-01', issueDate: '2026-09-02' }));
      await repo.crear(nueva({ customerId: nuevoId(), status: 'partial' }));
      await repo.crear(nueva({ status: 'paid' }));
      expect((await repo.buscarDeVenta(VENTA))!.id).toBe(c.id);
      expect((await repo.buscarNoAnuladaDeVenta(VENTA))!.id).toBe(c.id);
      expect(await repo.buscarDeVenta(nuevoId())).toBeNull();
      expect(await repo.buscarDeVenta('x')).toBeNull();
      // Abiertas o parciales del cliente: más vieja primero (vencimiento y luego emisión).
      expect((await repo.listarAbiertasDeCliente(CLIENTE)).map((x) => x.id)).toEqual([mismaFecha.id, otra.id, c.id]);
      expect(await repo.listarAbiertasDeCliente('x')).toEqual([]);
    });
  });

  it('anularSiSinAbonos es una sola operación condicionada a abierta y sin abonos; reabrirAnulada la deshace', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva({ saleId: VENTA }));
      expect(await repo.anularSiSinAbonos(VENTA)).toBe(true);
      expect((await repo.buscarDeVenta(VENTA))!.status).toBe('void');
      expect(await repo.buscarNoAnuladaDeVenta(VENTA)).toBeNull();
      expect(await repo.anularSiSinAbonos(VENTA)).toBe(false);
      await repo.reabrirAnulada(VENTA);
      expect((await repo.buscarDeVenta(VENTA))!.status).toBe('open');
      await repo.abonar(c.id, { paidAmountLeido: 0, abono, estado: 'partial' });
      expect(await repo.anularSiSinAbonos(VENTA)).toBe(false);
      expect(await repo.anularSiSinAbonos('x')).toBe(false);
      await repo.reabrirAnulada('x');
    });
  });

  it('reabrirAnulada no toca una anulada con abonos', async () => {
    await enA(async () => {
      await repo.crear(nueva({ saleId: VENTA, status: 'void', paidAmount: 100 }));
      await repo.reabrirAnulada(VENTA);
      expect((await repo.buscarDeVenta(VENTA))!.status).toBe('void');
    });
  });

  it('descontar baja el monto y deja constancia, condicionado a lo leído y a no estar anulada', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva({ amount: 10_000, paidAmount: 7_000, status: 'partial' }));
      const r = await repo.descontar({ id: c.id, amount: 10_000, paidAmount: 7_000 }, ajuste('r1'), 'paid');
      expect(r).toMatchObject({ id: c.id, amount: 7_000, status: 'paid' });
      expect(r!.ajustes).toEqual([ajuste('r1')]);
      // Lo leído ya no es lo guardado: no casa y no deja constancia.
      expect(await repo.descontar({ id: c.id, amount: 10_000, paidAmount: 7_000 }, ajuste('r2'), 'paid')).toBeNull();
      expect((await repo.buscarPorId(c.id))!.ajustes).toHaveLength(1);
      const anulada = await repo.crear(nueva({ status: 'void' }));
      expect(await repo.descontar({ id: anulada.id, amount: 500_000, paidAmount: 0 }, ajuste('r3'), 'open')).toBeNull();
      expect(await repo.descontar({ id: 'x', amount: 1, paidAmount: 0 }, ajuste('r4'), 'open')).toBeNull();
    });
  });

  it('listarConAjuste trae las cuentas con un descuento de esa operación; con cliente, solo las de ese cliente', async () => {
    await enA(async () => {
      const a = await repo.crear(nueva({ ajustes: [ajuste('r1')] }));
      await repo.crear(nueva({ customerId: nuevoId(), ajustes: [ajuste('r1')] }));
      await repo.crear(nueva({ ajustes: [ajuste('r9')] }));
      expect(await repo.listarConAjuste('r1')).toHaveLength(2);
      expect((await repo.listarConAjuste('r1', CLIENTE)).map((c) => c.id)).toEqual([a.id]);
      expect(await repo.listarConAjuste('r1', 'x')).toEqual([]);
      expect(await repo.listarConAjuste('nada')).toEqual([]);
    });
  });

  it('revertirAjuste devuelve el abono y quita la constancia, por cuenta o por venta', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva({ amount: 7_000, ajustes: [ajuste('r1'), ajuste('r2', 1_000)] }));
      const r = await repo.revertirAjuste({ cuentaId: c.id }, 'r1', 3_000);
      expect(r).toMatchObject({ id: c.id, amount: 10_000 });
      expect(r!.ajustes).toEqual([ajuste('r2', 1_000)]);
      // Ya no tiene ese descuento: no hay nada que revertir.
      expect(await repo.revertirAjuste({ cuentaId: c.id }, 'r1', 3_000)).toBeNull();

      const v = await repo.crear(nueva({ saleId: VENTA, amount: 4_000, ajustes: [ajuste('r5')] }));
      expect((await repo.revertirAjuste({ ventaId: VENTA }, 'r5', 3_000))).toMatchObject({ id: v.id, amount: 7_000, ajustes: [] });
      expect(await repo.revertirAjuste({ ventaId: 'x' }, 'r5', 3)).toBeNull();
    });
  });

  it('dos revertirAjuste a la vez devuelven el abono una sola vez (auditor-dinero)', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva({ amount: 7_000, ajustes: [ajuste('r1')] }));
      const rs = await Promise.all([
        repo.revertirAjuste({ cuentaId: c.id }, 'r1', 3_000),
        repo.revertirAjuste({ cuentaId: c.id }, 'r1', 3_000),
      ]);
      expect(rs.filter((r) => r === null)).toHaveLength(1);
      expect((await repo.buscarPorId(c.id))?.amount).toBe(10_000);
    });
  });

  it('un abono con nota vacía la devuelve vacía, como Mongo', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva({ amount: 5_000 }));
      const r = await repo.abonar(c.id, {
        paidAmountLeido: 0,
        abono: { date: '2026-12-01', amount: 1_000, userEmail: 'a@b.co', note: '' },
        estado: 'partial',
      });
      expect(r?.payments[r.payments.length - 1]).toHaveProperty('note', '');
    });
  });

  it('fijarEstado cambia solo el estado', async () => {
    await enA(async () => {
      const c = await repo.crear(nueva());
      await repo.fijarEstado(c.id, 'partial');
      expect(await repo.buscarPorId(c.id)).toMatchObject({ status: 'partial', amount: 500_000 });
      await repo.fijarEstado('x', 'paid');
    });
  });

  it('listar por vencimiento con filtros de sedes y estado; vivas = abiertas o parciales de esas sedes', async () => {
    await enA(async () => {
      const tarde = await repo.crear(nueva({ dueDate: '2026-12-01' }));
      const pronto = await repo.crear(nueva({ dueDate: '2026-10-01', payments: [abono], paidAmount: 200_000, status: 'partial' }));
      const pagada = await repo.crear(nueva({ status: 'paid' }));
      await repo.crear(nueva({ sedeId: SEDE2 }));
      const r = await repo.listar({ sedeIds: [SEDE] });
      expect(r.map((c) => c.id)).toEqual([pronto.id, pagada.id, tarde.id]);
      expect(r.find((c) => c.id === pronto.id)!.payments).toEqual([abono]);
      expect((await repo.listar({ estado: 'partial' })).map((c) => c.id)).toEqual([pronto.id]);
      expect(await repo.listar({ sedeIds: [] })).toEqual([]);
      const vivas = await repo.listarVivas([SEDE]);
      expect(vivas.map((v) => v.id).sort()).toEqual([pronto.id, tarde.id].sort());
      expect(vivas[0]).toEqual({ id: expect.any(String), _id: expect.any(String), amount: 500_000, paidAmount: expect.any(Number), dueDate: expect.any(String) });
      expect(await repo.listarVivas(null)).toHaveLength(3);
    });
  });

  it('aislamiento: la empresa B no ve, abona, descuenta ni anula lo de A', async () => {
    const c = await enA(() => repo.crear(nueva({ saleId: VENTA, ajustes: [ajuste('r1')] })));
    await enB(async () => {
      expect(await repo.listar({})).toEqual([]);
      expect(await repo.listarVivas(null)).toEqual([]);
      expect(await repo.buscarPorId(c.id)).toBeNull();
      expect(await repo.buscarDeVenta(VENTA)).toBeNull();
      expect(await repo.listarAbiertasDeCliente(CLIENTE)).toEqual([]);
      expect(await repo.listarConAjuste('r1')).toEqual([]);
      expect(await repo.abonar(c.id, { paidAmountLeido: 0, abono, estado: 'partial' })).toBeNull();
      expect(await repo.descontar({ id: c.id, amount: 500_000, paidAmount: 0 }, ajuste('r2'), 'open')).toBeNull();
      expect(await repo.revertirAjuste({ cuentaId: c.id }, 'r1', 3_000)).toBeNull();
      expect(await repo.anularSiSinAbonos(VENTA)).toBe(false);
      await repo.fijarEstado(c.id, 'void');
    });
    expect(await enA(() => repo.buscarPorId(c.id))).toMatchObject({ status: 'open', amount: 500_000, payments: [], ajustes: [ajuste('r1')] });
  });

  it('un cliente, una fecha o un autor en blanco se rechaza como en Mongoose', async () => {
    await enA(async () => {
      for (const campo of ['customerName', 'issueDate', 'dueDate', 'createdByEmail'] as const) {
        await expect(repo.crear(nueva({ [campo]: '' }))).rejects.toBeInstanceOf(Error);
      }
    });
  });
});
