import { describe, it, expect } from 'vitest';
import { ForbiddenException } from '@nestjs/common';

import { CajaService } from './caja.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import {
  movimientosEnMemoria,
  nuevoIdDePrueba,
  sedeDePrueba,
  sedesParaCaja,
  sesionesEnMemoria,
  ventasEnMemoria,
} from '../testing/caja-en-memoria.test';

/**
 * Ítem 3.9: alcance por sede en caja. El cajero de la sede A no ve la caja,
 * el historial ni el resumen del día de la sede B, ni le mete movimientos.
 */
describe('CajaService · alcance por sede', () => {
  const sedeA = nuevoIdDePrueba();
  const sedeB = nuevoIdDePrueba();
  const cajeroA = {
    userId: 'u1',
    role: 'cashier',
    permissions: ['caja.open'],
    sedeIds: [sedeA],
  } as unknown as JwtUser;

  function makeService() {
    const sessions = sesionesEnMemoria();
    const sedes = sedesParaCaja([
      sedeDePrueba({ id: sedeA, name: 'Centro' }),
      sedeDePrueba({ id: sedeB, name: 'Norte' }),
    ]);
    const movements = movimientosEnMemoria();
    const service = new CajaService(
      sessions as never,
      movements as never,
      ventasEnMemoria() as never,
      sedes as never,
      {} as never,
    );
    return { service, sessions, movements, sedes };
  }

  it('la caja actual y el historial de otra sede dan 403 sin consultar', async () => {
    const { service, sessions } = makeService();
    await expect(service.current(sedeB, cajeroA)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.history(sedeB, cajeroA)).rejects.toBeInstanceOf(ForbiddenException);
    expect(sessions.buscarAbierta).not.toHaveBeenCalled();
    expect(sessions.historial).not.toHaveBeenCalled();
  });

  it('abrir, cerrar o mover dinero en otra sede da 403', async () => {
    const { service, sessions, movements } = makeService();
    await expect(
      service.open({ sedeId: sedeB, openingAmount: 0 } as never, cajeroA),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.close({ sedeId: sedeB, countedAmount: 0 } as never, cajeroA),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.movement({ sedeId: sedeB, type: 'in', amount: 1000 } as never, cajeroA),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(sessions.abrir).not.toHaveBeenCalled();
    expect(movements.registrar).not.toHaveBeenCalled();
  });

  it('el resumen del día solo busca las sedes del usuario', async () => {
    const { service, sedes } = makeService();
    const resumen = await service.overview(cajeroA);
    expect(sedes.list).toHaveBeenCalledWith([sedeA]);
    expect(resumen.rows.map((r) => r.sedeId)).toEqual([sedeA]);
  });
});
