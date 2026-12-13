import { describe, it, expect } from 'vitest';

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
 * Arqueo con domicilios (checklist 1.5): el envío cobrado en efectivo entra al cajón.
 *
 * `summarize` es privado; se ejercita a través del método público `current`.
 * Se siembran las ventas del turno y se valida la fórmula:
 *   expectedCash = openingAmount + cashSalesTotal + movementsIn − movementsOut
 */
describe('CajaService.summarize con domicilios', () => {
  const sedeId = nuevoIdDePrueba();
  const user = {
    userId: 'u1', email: 'c@erp.local', name: 'C', role: 'cashier',
    sedeIds: [sedeId], permissions: [],
  } as unknown as JwtUser;

  function build(saleDocs: any[]) {
    const abierta = sesionDePrueba({ sedeId, openingAmount: 100_000 });
    return new CajaService(
      sesionesEnMemoria(() => [abierta]) as never,
      movimientosEnMemoria() as never,
      ventasEnMemoria(() => saleDocs) as never,
      {} as never,
      {} as never,
    );
  }

  it('domicilio en efectivo: total + propina + envío entran al efectivo esperado', async () => {
    const service = build([
      { total: 50_000, tip: 5_000, deliveryFee: 4_000, payment: { method: 'cash' } },
    ]);
    const { totals } = await service.current(sedeId, user);
    expect(totals!.cashSalesTotal).toBe(59_000);
    expect(totals!.expectedCash).toBe(159_000);
    expect(totals!.salesTotal).toBe(50_000);
  });

  it('domicilio con tarjeta/transferencia no aporta efectivo; venta sin deliveryFee (legado) sigue igual', async () => {
    const service = build([
      { total: 30_000, tip: 0, deliveryFee: 4_000, payment: { method: 'card' } },
      { total: 20_000, tip: 0, deliveryFee: 3_000, payment: { method: 'transfer' } },
      { total: 10_000, tip: 1_000, payment: { method: 'cash' } },
    ]);
    const { totals } = await service.current(sedeId, user);
    expect(totals!.cashSalesTotal).toBe(11_000);
    expect(totals!.expectedCash).toBe(111_000);
  });

  it('cobro mixto (ítem 6.9): solo la parte en efectivo, neta del vuelto, entra al cajón', async () => {
    const service = build([
      {
        total: 50_000,
        tip: 5_000,
        deliveryFee: 4_000,
        payment: { method: 'card', received: 30_000, change: 1_000 },
        payments: [
          { method: 'card', amount: 30_000 },
          { method: 'cash', amount: 29_000 },
        ],
      },
      { total: 10_000, payment: { method: 'cash' } },
    ]);
    const { totals } = await service.current(sedeId, user);
    expect(totals!.cashSalesTotal).toBe(39_000);
    expect(totals!.expectedCash).toBe(139_000);
    expect(totals!.salesTotal).toBe(60_000);
  });
});
