import { describe, it, expect, beforeEach } from 'vitest';

import { CajaService } from './caja.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import {
  movimientosEnMemoria,
  nuevoIdDePrueba,
  sesionDePrueba,
  sesionesEnMemoria,
  ventasEnMemoria,
} from '../testing/caja-en-memoria.test';

/**
 * Aritmética del arqueo de caja: CajaService.summarize.
 *
 * `summarize` es privado; se ejercita a través del método público `current`,
 * que busca el turno abierto y luego suma las ventas y los movimientos del
 * turno. Se siembran esos resultados y se valida la fórmula:
 *   expectedCash = openingAmount + cashSalesTotal + movementsIn − movementsOut
 *
 * Constructor (orden): (sessions, movements, ventas, sedes, params)
 */
describe('CajaService.summarize (aritmética del arqueo)', () => {
  const sedeId = nuevoIdDePrueba();

  const user: JwtUser = {
    userId: 'u1',
    email: 'cajero@erp.local',
    name: 'Cajero',
    role: 'cashier',
    sedeIds: [sedeId],
    permissions: [],
  } as unknown as JwtUser;

  const openingAmount = 100_000;

  let service: CajaService;

  // Siembra las ventas completadas y los movimientos del turno abierto.
  function wire(saleDocs: any[], movementDocs: any[]) {
    const abierta = sesionDePrueba({ sedeId, openingAmount });
    service = new CajaService(
      sesionesEnMemoria(() => [abierta]) as never, // sessions
      movimientosEnMemoria(() => movementDocs) as never, // movements
      ventasEnMemoria(() => saleDocs) as never, // ventas
      {} as never, // sedes
      {} as never, // params
    );
  }

  beforeEach(() => {
    wire([], []);
  });

  it('expectedCash = base + ventas efectivo + entradas − salidas', async () => {
    const saleDocs = [
      { total: 50_000, tip: 0, payment: { method: 'cash' } },
      { total: 30_000, tip: 0, payment: { method: 'cash' } },
    ];
    const movementDocs = [
      { type: 'in', amount: 20_000 },
      { type: 'out', amount: 5_000 },
    ];
    wire(saleDocs, movementDocs);

    const { totals } = await service.current(sedeId, user);

    // cashSalesTotal = 50k + 30k = 80k
    expect(totals!.cashSalesTotal).toBe(80_000);
    expect(totals!.movementsIn).toBe(20_000);
    expect(totals!.movementsOut).toBe(5_000);
    // expectedCash = 100k + 80k + 20k − 5k = 195k
    expect(totals!.expectedCash).toBe(195_000);
    // salesTotal suma TODAS las ventas (no solo efectivo)
    expect(totals!.salesTotal).toBe(80_000);
    expect(totals!.salesCount).toBe(2);
  });

  it('solo cuenta como efectivo las ventas con método cash (no tarjeta/crédito)', async () => {
    const saleDocs = [
      { total: 40_000, tip: 0, payment: { method: 'cash' } },
      { total: 60_000, tip: 0, payment: { method: 'card' } },
      { total: 25_000, tip: 0, payment: { method: 'credit' } },
      { total: 15_000, tip: 0, payment: { method: 'transfer' } },
    ];
    wire(saleDocs, []);

    const { totals } = await service.current(sedeId, user);

    // Solo la venta 'cash' entra al efectivo.
    expect(totals!.cashSalesTotal).toBe(40_000);
    // salesTotal agrega todas las ventas del turno.
    expect(totals!.salesTotal).toBe(140_000);
    expect(totals!.salesCount).toBe(4);
    // expectedCash = 100k + 40k + 0 − 0 = 140k
    expect(totals!.expectedCash).toBe(140_000);
  });

  it('la propina en efectivo se suma al efectivo esperado (se cobra encima del total)', async () => {
    const saleDocs = [
      { total: 50_000, tip: 5_000, payment: { method: 'cash' } },
      // La propina de una venta con tarjeta NO entra al cajón de efectivo.
      { total: 30_000, tip: 3_000, payment: { method: 'card' } },
    ];
    wire(saleDocs, []);

    const { totals } = await service.current(sedeId, user);

    // cashSalesTotal = (50k + 5k propina) = 55k; la tarjeta no aporta.
    expect(totals!.cashSalesTotal).toBe(55_000);
    // salesTotal NO incluye propina: 50k + 30k = 80k.
    expect(totals!.salesTotal).toBe(80_000);
    // expectedCash = 100k + 55k = 155k.
    expect(totals!.expectedCash).toBe(155_000);
  });

  it('los movimientos de salida (out y sangria) restan del efectivo; solo "in" suma', async () => {
    const saleDocs = [{ total: 10_000, tip: 0, payment: { method: 'cash' } }];
    const movementDocs = [
      { type: 'in', amount: 8_000 },
      { type: 'out', amount: 3_000 },
      // Cualquier tipo distinto de 'in' se trata como salida (filter type !== 'in').
      { type: 'sangria', amount: 2_000 },
    ];
    wire(saleDocs, movementDocs);

    const { totals } = await service.current(sedeId, user);

    expect(totals!.movementsIn).toBe(8_000);
    // 3k (out) + 2k (sangria) = 5k de salidas.
    expect(totals!.movementsOut).toBe(5_000);
    // expectedCash = 100k + 10k + 8k − 5k = 113k.
    expect(totals!.expectedCash).toBe(113_000);
  });

  it('sin ventas ni movimientos el efectivo esperado es solo la base de apertura', async () => {
    wire([], []);

    const { totals } = await service.current(sedeId, user);

    expect(totals!.cashSalesTotal).toBe(0);
    expect(totals!.movementsIn).toBe(0);
    expect(totals!.movementsOut).toBe(0);
    expect(totals!.expectedCash).toBe(openingAmount);
  });
});
