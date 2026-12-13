import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';

import { LedgerService } from './ledger.service';
import { ACC } from '../domain/ledger.constants';
import { AsientoYaReversadoError, OrigenVivoDuplicadoError } from '../domain/asiento';
import {
  asientoDePrueba,
  asientosEnMemoria,
  cuentasEnMemoria,
} from '../testing/libro-en-memoria.test';

/**
 * Idempotencia del libro apoyada en el índice único (checklist 1.13).
 *
 * Antes la única defensa era «buscar y luego crear» en `safePost`: dos
 * requests a la vez (reintento del cliente, webhook duplicado) pasaban las dos
 * por la búsqueda y dejaban dos asientos de la misma venta. Ahora el índice
 * `origen_vivo_unico` rechaza el segundo y `post` devuelve el que ya existe,
 * en lugar de fallar o duplicar. (El E11000 y el consecutivo los cubre
 * `asiento.mongo-repository.spec.ts`; aquí, lo que el servicio hace con ellos.)
 */
describe('LedgerService · un asiento vivo por origen', () => {
  const SEDE = '68b0f3c2a1d4e5f6a7b8c9d0';
  let entries: ReturnType<typeof asientosEnMemoria>;
  let service: LedgerService;

  beforeEach(() => {
    entries = asientosEnMemoria();
    service = new LedgerService(cuentasEnMemoria() as never, entries as never);
    // Ningún año cerrado: estas pruebas no son del cierre anual.
    vi.spyOn(service, 'anioCerrado').mockResolvedValue(false);
  });

  const venta = {
    date: '2026-10-14',
    sourceType: 'sale',
    sourceId: 'venta-1',
    memo: 'Venta FV-1',
    lines: [
      { accountCode: ACC.CAJA, debit: 10_000, sedeId: SEDE },
      { accountCode: ACC.INGRESOS_VENTAS, credit: 10_000, sedeId: SEDE },
    ],
  };

  it('si el índice rechaza el duplicado, devuelve el asiento vivo que ya existía', async () => {
    const existente = asientoDePrueba({ sourceType: 'sale', sourceId: 'venta-1' });
    entries.filas.push(existente);

    await expect(service.post(venta)).resolves.toBe(existente);
    expect(entries.registrar).toHaveBeenCalledTimes(1);
    expect(entries.buscarVivoPorOrigen).toHaveBeenCalledWith('sale', 'venta-1');
    expect(entries.filas).toHaveLength(1);
  });

  it('dos posteos del mismo origen dejan un solo asiento, y los dos reciben el mismo', async () => {
    const [a, b] = await Promise.all([service.post(venta), service.post(venta)]);
    expect(a.id).toBe(b.id);
    expect(entries.filas).toHaveLength(1);
  });

  it('si el duplicado ya no aparece al buscarlo, el error original sube', async () => {
    entries.registrar.mockRejectedValueOnce(new OrigenVivoDuplicadoError());
    await expect(service.post(venta)).rejects.toBeInstanceOf(OrigenVivoDuplicadoError);
  });

  it('sin sourceId no hay idempotencia que aplicar: el error sube tal cual', async () => {
    entries.registrar.mockRejectedValueOnce(new OrigenVivoDuplicadoError());
    await expect(service.post({ ...venta, sourceId: undefined })).rejects.toBeInstanceOf(
      OrigenVivoDuplicadoError,
    );
  });

  it('busca el origen solo entre asientos vivos: uno reversado no cuenta como posteado', async () => {
    entries.filas.push(
      asientoDePrueba({ sourceType: 'expense', sourceId: 'g-1', reversedBy: 'as-9' }),
    );
    expect(await service.findBySource('expense', 'g-1')).toBeNull();
    expect(entries.buscarVivoPorOrigen).toHaveBeenCalledWith('expense', 'g-1');
  });

  it('un origen reversado puede volver a postearse (editar un gasto)', async () => {
    entries.filas.push(
      asientoDePrueba({ sourceType: 'expense', sourceId: 'g-1', reversedBy: 'as-9' }),
    );
    const nuevo = await service.post({ ...venta, sourceType: 'expense', sourceId: 'g-1' });
    expect(entries.filas).toHaveLength(2);
    expect(nuevo.sourceId).toBe('g-1');
  });

  describe('asientos manuales', () => {
    it('no pueden usar un origen del sistema (ocuparían el lugar del asiento real)', async () => {
      for (const sourceType of ['sale', 'expense', 'reversal:sale']) {
        await expect(
          service.postFromDto({ ...venta, sourceType } as never, 'a@b.co'),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(entries.registrar).not.toHaveBeenCalled();
    });

    it('una referencia repetida es un 409, no la devolución silenciosa del anterior', async () => {
      entries.filas.push(asientoDePrueba({ sourceType: 'ajuste', sourceId: 'FAC-9' }));
      await expect(
        service.postFromDto({ ...venta, sourceType: 'ajuste', sourceId: 'FAC-9' } as never, 'a@b.co'),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('reversa', () => {
    const original = (campos = {}) => {
      const o = asientoDePrueba({ id: 'as-1', number: 'AS-000001', ...campos });
      entries.filas.push(o);
      return o;
    };

    describe('fecha del contra-asiento', () => {
      // Hoy en Bogotá: 14-oct-2026 (02:00 UTC del 15 sigue siendo 14 allá).
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-10-15T02:00:00Z'));
      });
      afterEach(() => vi.useRealTimers());

      const reversar = async (date: string, fecha?: string) => {
        original({ date });
        return service.reverse('as-1', 'a@b.co', fecha);
      };

      it('original del mismo mes: lleva la fecha del original (desaparece del mes)', async () => {
        const contra = await reversar('2026-10-03');
        expect(contra.date).toBe('2026-10-03');
      });

      it('original de un mes anterior: va hoy, y el memo deja número y fecha del original', async () => {
        // C. Co. art. 57 (orden cronológico) y E.T. art. 484: la anulación
        // se reconoce en el período en que ocurre; septiembre no se reabre.
        const contra = await reversar('2026-09-30');
        expect(contra.date).toBe('2026-10-14');
        expect(contra.memo).toContain('AS-000001');
        expect(contra.memo).toContain('2026-09-30');
      });

      it('acepta una fecha explícita entre la del original y hoy', async () => {
        const contra = await reversar('2026-09-30', '2026-10-01');
        expect(contra.date).toBe('2026-10-01');
      });

      it('rechaza una fecha anterior al original o futura', async () => {
        original({ date: '2026-09-30' });
        await expect(service.reverse('as-1', 'a@b.co', '2026-09-29')).rejects.toBeInstanceOf(
          BadRequestException,
        );
        await expect(service.reverse('as-1', 'a@b.co', '2026-10-15')).rejects.toBeInstanceOf(
          BadRequestException,
        );
        await expect(service.reverse('as-1', 'a@b.co', '14/10/2026')).rejects.toBeInstanceOf(
          BadRequestException,
        );
        expect(entries.reversar).not.toHaveBeenCalled();
      });

      it('un original con fecha posterior a hoy se reversa en su propia fecha', async () => {
        const contra = await reversar('2026-11-02');
        expect(contra.date).toBe('2026-11-02');
      });
    });

    it('si el contra-asiento existe pero el original quedó sin puntero, lo repara', async () => {
      // Una reversa anterior creó el contra-asiento y falló al marcar el
      // original: sin reparar, el original seguiría «vivo» y el reposteo del
      // gasto editado se tomaría por ya hecho. El repositorio lo repara.
      const doc = original();
      entries.filas.push(asientoDePrueba({ id: 'as-2', sourceType: 'reversal:sale', reversalOf: 'as-1' }));

      await expect(service.reverseBySource('sale', 'venta-1')).resolves.toBeNull();
      expect(doc.reversedBy).toBe('as-2');
    });

    it('si no puede reparar el puntero, falla (y queda pendiente de conciliar)', async () => {
      original();
      entries.reversar.mockRejectedValueOnce(new Error('sin red'));

      await expect(service.reverseBySource('sale', 'venta-1')).rejects.toThrow('sin red');
    });

    it('si otra reversa ganó la carrera, responde «ya reversado» (400)', async () => {
      original();
      entries.reversar.mockRejectedValueOnce(new AsientoYaReversadoError());

      await expect(service.reverse('as-1')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('reverseBySource toma esa carrera como hecha (no es un fallo que conciliar)', async () => {
      original();
      entries.reversar.mockRejectedValueOnce(new AsientoYaReversadoError());

      await expect(service.reverseBySource('sale', 'venta-1')).resolves.toBeNull();
    });
  });
});
