import { describe, it, expect, beforeEach } from 'vitest';

import { LedgerService } from './ledger.service';
import { asientosEnMemoria, cuentasEnMemoria } from '../testing/libro-en-memoria.test';

/**
 * `sedeIds` empuja a la base el alcance por sede (checklist 3.3): «todos los
 * renglones en mis sedes». Cómo se arma ese filtro lo fija
 * `asiento.mongo-repository.spec.ts`; aquí, lo que el servicio le pide.
 */
describe('LedgerService · listEntries', () => {
  const S1 = '64b000000000000000000001';
  let entries: ReturnType<typeof asientosEnMemoria>;
  let service: LedgerService;

  beforeEach(() => {
    entries = asientosEnMemoria();
    service = new LedgerService(cuentasEnMemoria() as never, entries as never);
  });

  it('pasa los filtros y el alcance por sede tal cual, con el tope por omisión de 200', async () => {
    await service.listEntries({ sedeIds: [S1], sourceType: 'sale', accountCode: '1105', from: '2026-01-01' });
    expect(entries.listar).toHaveBeenCalledWith({
      sedeIds: [S1],
      sourceType: 'sale',
      accountCode: '1105',
      from: '2026-01-01',
      limit: 200,
    });
  });

  it.each([
    [undefined, 200],
    [50, 50],
    [0, 1],
    [-5, 1],
    [5_000, 1_000],
  ])('limit %s se acota a %s', async (pedido, esperado) => {
    await service.listEntries({ limit: pedido });
    expect(entries.listar).toHaveBeenCalledWith(expect.objectContaining({ limit: esperado }));
  });

  it('sin sedeIds no manda alcance (dueño: empresa entera)', async () => {
    await service.listEntries({});
    expect((entries.listar.mock.calls[0] as any[])[0].sedeIds).toBeUndefined();
  });

  it('getEntry de un id que no existe es 404', async () => {
    await expect(service.getEntry('nada')).rejects.toThrow(/no encontrado/);
  });
});
