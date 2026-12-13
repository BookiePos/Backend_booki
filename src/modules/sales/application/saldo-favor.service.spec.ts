import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { SaldoFavorService } from './saldo-favor.service';
import { ClaveDuplicadaError } from '../domain/repositories/errores';
import type { SaldoFavorMovimientoData } from '../domain/saldo-favor-registros';
import {
  movimientosSaldoEnMemoria,
  nuevoIdDePrueba,
  saldosEnMemoria,
} from '../testing/repositorios-en-memoria.test';

/**
 * Saldo a favor por cliente (Fase 6C): abono y consumo idempotentes por
 * origen, consumo atómico contra el saldo, reverso al anular y reporte que
 * concilia saldo, auxiliar y mayor de la 2805.
 *
 * Los repositorios son dobles en memoria que respetan lo que la base
 * garantiza: cada operación evalúa su condición y escribe en un solo paso.
 */
describe('SaldoFavorService', () => {
  const A = nuevoIdDePrueba();
  let libro: number;
  let svc: SaldoFavorService;
  let saldos: ReturnType<typeof saldosEnMemoria>;
  let movimientos: ReturnType<typeof movimientosSaldoEnMemoria>;
  const movs = () => movimientos.filas;

  beforeEach(() => {
    libro = 0;
    saldos = saldosEnMemoria();
    movimientos = movimientosSaldoEnMemoria();
    const ledger: any = {
      trialBalance: vi.fn(async () => ({ rows: [{ code: '2805', debit: 0, credit: libro }] })),
    };
    svc = new SaldoFavorService(saldos, movimientos, ledger);
  });

  const abono = (amount: number, sourceId = 'r1', customerId: string | null = A) =>
    svc.abonar({ customerId, amount, sourceType: 'sale_return', sourceId });
  const consumo = (amount: number, saleId: string) => svc.consumir({ customerId: A, amount, saleId });
  const saldo = () => svc.saldoDe(A);
  /** El saldo cuadra peso por peso con el auxiliar. */
  const cuadra = async () => {
    const r = await svc.reporte();
    expect(r.filas.filter((f) => f.descuadre !== 0)).toEqual([]);
  };
  const envejecer = () => movs().forEach((m) => (m.createdAt = new Date(0)));
  const caida = () => Promise.reject(new Error('base caída'));
  const reservado = (campos: Partial<SaldoFavorMovimientoData>): SaldoFavorMovimientoData => {
    const id = nuevoIdDePrueba();
    const m = {
      id,
      _id: id,
      customerId: A,
      tipo: 'abono',
      amount: 7_000,
      sourceType: 'sale_return',
      sourceId: 'r9',
      fecha: '2026-10-01',
      aplicado: false,
      createdAt: new Date(),
      ...campos,
    } as SaldoFavorMovimientoData;
    movs().push(m);
    return m;
  };

  it('abona una vez por origen', async () => {
    await abono(5_000);
    await abono(5_000);
    expect(await saldo()).toBe(5_000);
    expect(movs()).toHaveLength(1);
  });

  it('consume de forma atómica: si no alcanza, 409 y no queda movimiento', async () => {
    await abono(5_000);
    await expect(consumo(6_000, 's1')).rejects.toBeInstanceOf(ConflictException);
    expect(movs().filter((m) => m.tipo === 'consumo')).toHaveLength(0);
    await consumo(3_000, 's1');
    // El reintento de la misma venta no gasta otra vez.
    await consumo(3_000, 's1');
    expect(await saldo()).toBe(2_000);
    await cuadra();
  });

  it('dos cobros a la vez no gastan el mismo peso', async () => {
    await abono(5_000);
    const r = await Promise.allSettled([consumo(4_000, 's1'), consumo(4_000, 's2')]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(await saldo()).toBe(1_000);
    await cuadra();
  });

  it('anular la venta devuelve lo gastado, una sola vez', async () => {
    await abono(5_000);
    await consumo(3_000, 's1');
    await svc.revertirConsumo('s1');
    await svc.revertirConsumo('s1');
    expect(await saldo()).toBe(5_000);
    // Una venta sin consumo no hace nada.
    await svc.revertirConsumo('otra');
    expect(movs()).toHaveLength(3);
  });

  it('reporte: saldo por tercero, sin tercero y diferencia contra el mayor de la 2805', async () => {
    await abono(5_000);
    await abono(1_000, 'r2', null);
    await consumo(2_000, 's1');
    libro = 4_500;
    const r = await svc.reporte();
    expect(r.filas).toEqual([
      { customerId: A, customerName: undefined, saldo: 3_000, movimientos: 3_000, descuadre: 0 },
    ]);
    expect(r.totalClientes).toBe(3_000);
    expect(r.sinTercero).toBe(1_000);
    expect(r.libro2805).toBe(4_500);
    // $500 en la 2805 sin auxiliar: saldos de antes de la Fase 6C.
    expect(r.diferenciaLibro).toBe(500);
  });

  it('aplicar otra vez un movimiento ya aplicado no mueve nada', async () => {
    await abono(5_000);
    expect(movs()[0]!.aplicado).toBe(true);
    await (svc as any).aplicar(movs()[0]);
    await consumo(2_000, 's1');
    await (svc as any).aplicar(movs()[1]);
    expect(await saldo()).toBe(3_000);
    await cuadra();
  });

  it('si la escritura del saldo falla, abonar y revertir retiran el movimiento (como consumir)', async () => {
    saldos.sumar.mockImplementationOnce(caida);
    await expect(abono(5_000)).rejects.toThrow('base caída');
    expect(movs()).toHaveLength(0);
    await abono(5_000);
    await consumo(2_000, 's1');
    saldos.sumar.mockImplementationOnce(caida);
    await svc.revertirConsumo('s1');
    expect(movs().filter((m) => m.tipo === 'reverso')).toHaveLength(0);
    await svc.revertirConsumo('s1');
    expect(await saldo()).toBe(5_000);
    await cuadra();
  });

  it('el barrido aplica los movimientos que quedaron reservados sin efecto', async () => {
    // Un corte entre el auxiliar y el saldo: el abono quedó reservado, sin aplicar.
    reservado({ createdAt: new Date(0) });
    const r = await svc.aplicarPendientes();
    expect(r).toEqual({ aplicados: 1, fallidos: 0 });
    expect(await saldo()).toBe(7_000);
    expect(await svc.aplicarPendientes()).toEqual({ aplicados: 0, fallidos: 0 });
  });

  describe('cortes y concurrencia (deuda de la 6C): el saldo se mueve y se marca en una sola escritura', () => {
    it('corte DESPUÉS de mover el saldo y antes de confirmar: el barrido confirma sin mover otra vez', async () => {
      movimientos.confirmar.mockImplementationOnce(caida);
      await abono(5_000);
      expect(await saldo()).toBe(5_000);
      expect(movs()[0]!.aplicado).toBe(false);
      envejecer();
      expect(await svc.aplicarPendientes()).toEqual({ aplicados: 1, fallidos: 0 });
      expect(await saldo()).toBe(5_000);
      expect(movs()[0]!.aplicado).toBe(true);
      await cuadra();
    });

    it('lo mismo con un consumo: no se cobra dos veces ni se da por «ya no alcanza»', async () => {
      await abono(5_000);
      movimientos.confirmar.mockImplementationOnce(caida);
      await consumo(5_000, 's1');
      expect(await saldo()).toBe(0);
      envejecer();
      // El saldo quedó en 0: si el barrido lo reintentara a ciegas, diría que no alcanza.
      expect(await svc.aplicarPendientes()).toEqual({ aplicados: 1, fallidos: 0 });
      expect(await saldo()).toBe(0);
      await cuadra();
    });

    it('la petición y el barrido a la vez sobre el mismo movimiento lo aplican una sola vez', async () => {
      const m = reservado({ createdAt: new Date(0) });
      await Promise.all([
        (svc as any).aplicar(m),
        (svc as any).aplicar(m),
        svc.aplicarPendientes(),
        abono(7_000, 'r9'),
      ]);
      expect(await saldo()).toBe(7_000);
      await cuadra();
    });

    it('el saldo se movió pero la respuesta se perdió: retirar el consumo devuelve el peso', async () => {
      await abono(5_000);
      const real = saldos.descontar.getMockImplementation()!;
      saldos.descontar.mockImplementationOnce(async (...a: Parameters<typeof real>) => {
        await real(...a);
        throw new Error('respuesta perdida');
      });
      await expect(consumo(3_000, 's1')).rejects.toThrow('respuesta perdida');
      expect(await saldo()).toBe(5_000);
      expect(movs().filter((m) => m.tipo === 'consumo')).toHaveLength(0);
      expect(saldos.filas[0]!.marcas).toHaveLength(1);
      await cuadra();
    });

    it('base caída del todo: el movimiento queda reservado y el reintento lo termina, una vez', async () => {
      saldos.sumar.mockImplementationOnce(caida);
      saldos.deshacer.mockImplementationOnce(caida);
      await expect(abono(5_000)).rejects.toThrow('base caída');
      // No se pudo comprobar si el saldo se movió: no se retira a ciegas.
      expect(movs()).toHaveLength(1);
      expect(movs()[0]!.aplicado).toBe(false);
      await abono(5_000);
      await abono(5_000);
      expect(await saldo()).toBe(5_000);
      expect(movs()).toHaveLength(1);
      expect(movs()[0]!.aplicado).toBe(true);
      await cuadra();
    });

    it('el reintento de la operación termina un movimiento que quedó a medias, sin esperar al barrido', async () => {
      await abono(5_000);
      reservado({ tipo: 'consumo', amount: 2_000, sourceType: 'sale', sourceId: 's1' });
      reservado({ tipo: 'abono', amount: 1_000, sourceType: 'sale_return', sourceId: 'r2' });
      await consumo(2_000, 's1');
      await consumo(2_000, 's1');
      await abono(1_000, 'r2');
      await abono(1_000, 'r2');
      expect(await saldo()).toBe(4_000);
      expect(movs().every((m) => m.aplicado)).toBe(true);
      await cuadra();
    });

    it('dos primeros abonos a la vez del mismo cliente: el choque del upsert se repite y entran los dos', async () => {
      saldos.sumar.mockImplementationOnce(async () => {
        // Otro abono crea la fila justo antes: este upsert choca con el índice único.
        await abono(2_000, 'r2');
        throw new ClaveDuplicadaError('saldo_del_cliente');
      });
      await abono(3_000, 'r1');
      expect(await saldo()).toBe(5_000);
      await cuadra();
    });

    it('muchos movimientos a la vez: el saldo cuadra peso por peso con el auxiliar', async () => {
      await abono(10_000, 'base');
      const r = await Promise.allSettled([
        ...Array.from({ length: 15 }, (_, i) => abono(1_000 + i, `r${i}`)),
        ...Array.from({ length: 15 }, (_, i) => abono(1_000 + i, `r${i}`)),
        ...Array.from({ length: 12 }, (_, i) => consumo(3_000 + i, `s${i}`)),
        ...Array.from({ length: 12 }, (_, i) => consumo(3_000 + i, `s${i}`)),
        svc.aplicarPendientes(),
      ]);
      const abonado = 10_000 + Array.from({ length: 15 }, (_, i) => 1_000 + i).reduce((a, b) => a + b, 0);
      const gastado = movs().filter((m) => m.tipo === 'consumo').reduce((a, m) => a + m.amount, 0);
      expect(await saldo()).toBe(abonado - gastado);
      expect(await saldo()).toBeGreaterThanOrEqual(0);
      expect(movs().filter((m) => m.tipo === 'abono')).toHaveLength(16);
      expect(movs().every((m) => m.aplicado)).toBe(true);
      // Solo fallan consumos, y solo por saldo insuficiente.
      expect(r.filter((x) => x.status === 'rejected').every((x: any) => x.reason instanceof ConflictException)).toBe(true);
      await cuadra();
    });

    it('la poda quita solo las marcas confirmadas y viejas', async () => {
      await abono(5_000, 'viejo');
      await abono(1_000, 'reciente');
      movimientos.confirmar.mockImplementationOnce(caida);
      await abono(2_000, 'sin-confirmar');
      // Viejos el primero (confirmado) y el tercero (sin confirmar: su marca es lo que lo protege).
      movs()[0]!.createdAt = new Date(Date.now() - SaldoFavorService.PODA_MS - 1_000);
      movs()[2]!.createdAt = new Date(Date.now() - SaldoFavorService.PODA_MS - 1_000);
      expect(movs()[2]!.aplicado).toBe(false);
      await (svc as any).podarMarcas();
      const marcas = () => saldos.filas[0]!.marcas;
      expect(marcas()).toEqual([movs()[1]!.id, movs()[2]!.id]);
      // El barrido confirma el que faltaba sin moverlo otra vez; lo ya podado no se vuelve a aplicar.
      expect(await svc.aplicarPendientes()).toEqual({ aplicados: 1, fallidos: 0 });
      expect(await saldo()).toBe(8_000);
      await cuadra();
    });
  });
});
