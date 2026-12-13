import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';

import { LedgerService } from './ledger.service';
import { ACC } from '../domain/ledger.constants';
import {
  asientoDePrueba,
  asientosEnMemoria,
  cuentasEnMemoria,
} from '../testing/libro-en-memoria.test';
import { ORIGEN_CIERRE, ORIGEN_TRASLADO } from '../domain/cierre-anual';

/**
 * Guardas del libro alrededor del cierre anual (R4, revisión 1.16): un año
 * cerrado no recibe asientos manuales ni reversas con su fecha, y los asientos
 * del cierre solo se deshacen desde «Reabrir el año».
 */
describe('LedgerService · año cerrado', () => {
  let entries: ReturnType<typeof asientosEnMemoria>;
  let service: LedgerService;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-10T17:00:00Z'));
    // 2025 está cerrado: existe su asiento `cierre_anual` vivo.
    entries = asientosEnMemoria([
      asientoDePrueba({ id: 'c25', sourceType: ORIGEN_CIERRE, sourceId: '2025', date: '2025-12-31' }),
    ]);
    service = new LedgerService(cuentasEnMemoria() as never, entries as never);
  });
  afterEach(() => vi.useRealTimers());

  const manual = (date: string) => ({
    date,
    memo: 'Ajuste',
    lines: [
      { accountCode: ACC.CAJA, debit: 1_000 },
      { accountCode: ACC.INGRESOS_VENTAS, credit: 1_000 },
    ],
  });

  it('anioCerrado mira el asiento de cierre vivo del año', async () => {
    expect(await service.anioCerrado(2025)).toBe(true);
    expect(await service.anioCerrado(2024)).toBe(false);
  });

  it('un asiento manual con fecha de un año cerrado es 400', async () => {
    await expect(service.postFromDto(manual('2025-12-20') as never, 'a@b.co')).rejects.toThrow(
      /2025 está cerrado/,
    );
    expect(entries.registrar).not.toHaveBeenCalled();
  });

  it('un asiento manual del año abierto pasa', async () => {
    await expect(service.postFromDto(manual('2026-03-01') as never, 'a@b.co')).resolves.toBeTruthy();
  });

  it('un asiento manual no puede usar el origen del cierre', async () => {
    await expect(
      service.postFromDto({ ...manual('2026-03-01'), sourceType: ORIGEN_CIERRE } as never, 'a@b.co'),
    ).rejects.toThrow(BadRequestException);
  });

  const asiento = (sourceType: string, date: string) =>
    asientoDePrueba({
      id: 'as-9',
      number: 'AS-000009',
      date,
      sourceType,
      sourceId: '2024',
      totalDebit: 1_000,
      totalCredit: 1_000,
      lines: [
        { accountCode: ACC.CAJA, accountName: 'Caja', debit: 1_000, credit: 0 },
        { accountCode: ACC.INGRESOS_VENTAS, accountName: 'Ingresos', debit: 0, credit: 1_000 },
      ],
    });

  it.each([ORIGEN_CIERRE, ORIGEN_TRASLADO])(
    'reversar a mano un asiento del cierre (%s) es 400',
    async (origen) => {
      entries.filas.push(asiento(origen, '2025-12-31'));
      await expect(service.reverse('as-9', 'a@b.co')).rejects.toThrow(/Reabrir el año/);
      expect(entries.reversar).not.toHaveBeenCalled();
    },
  );

  it('una reversa con fecha dentro del año cerrado es 400', async () => {
    entries.filas.push(asiento('manual', '2025-11-30'));
    await expect(service.reverse('as-9', 'a@b.co', '2025-12-15')).rejects.toThrow(
      /2025 está cerrado/,
    );
  });
});
