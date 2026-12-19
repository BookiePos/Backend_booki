import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';

// El servicio aún importa el esquema de nómina electrónica (einvoicing): SWC emite
// `Object` como metadata de los @Prop() con uniones de literales y @nestjs/mongoose
// revienta al importarlo. Mismo patrón que el resto de las pruebas.
vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: {
      createForClass: () => ({ index: () => undefined, pre: () => undefined }),
    },
  };
});

import { PayrollService } from './payroll.service';
import { deduccionesEnMemoria, nuevoIdDePrueba } from '../testing/repositorios-en-memoria.test';

/**
 * Anular un fiado de empleado (checklist 1.6): el consumo POS que la venta dejó
 * en nómina se cancela mientras no se haya descontado. Si ya entró en una
 * corrida (`applied`), la anulación se rechaza: el dinero ya salió de la
 * colilla y devolverlo es un ajuste de nómina, no un cambio de estado.
 *
 * Constructor (orden):
 *   settings, corridas, employees, attendance, sedes, deductions, mail, params,
 *   ledgerPosting
 */
describe('PayrollService.cancelSaleDeduction', () => {
  const SALE = 'venta-1';
  let deductions: ReturnType<typeof deduccionesEnMemoria>;
  let service: PayrollService;

  function con(iniciales: Parameters<typeof deduccionesEnMemoria>[0] = []) {
    deductions = deduccionesEnMemoria(iniciales);
    service = new PayrollService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      deductions as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  }

  beforeEach(() => con());

  it('cancela el consumo pendiente o aprobado de esa venta', async () => {
    con([
      { source: 'sale', sourceId: SALE, status: 'pending' },
      { source: 'sale', sourceId: SALE, status: 'approved' },
      { source: 'sale', sourceId: 'otra-venta', status: 'pending' },
    ]);

    await service.cancelSaleDeduction(SALE);

    expect(deductions.cancelarDeVenta).toHaveBeenCalledWith(SALE);
    expect(deductions.filas.map((d) => d.status)).toEqual(['cancelled', 'cancelled', 'pending']);
  });

  it('si ya se descontó en una nómina, rechaza y no toca nada', async () => {
    con([{ source: 'sale', sourceId: SALE, status: 'applied', appliedPeriod: '2026-09', amount: 16_900 }]);

    await expect(service.cancelSaleDeduction(SALE)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(deductions.cancelarDeVenta).not.toHaveBeenCalled();
  });

  it('si una corrida lo aplica a la vez (la cancelación no lo toma), rechaza', async () => {
    // Primera mirada: nada aplicado. Tras la cancelación: la corrida ya lo tomó.
    deductions.buscarAplicadaDeVenta
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ status: 'applied', appliedPeriod: '2026-10' } as never);

    await expect(service.cancelSaleDeduction(SALE)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('restoreSaleDeduction devuelve el consumo cancelado a pendiente', async () => {
    con([{ source: 'sale', sourceId: SALE, status: 'cancelled' }]);

    await service.restoreSaleDeduction(SALE);

    expect(deductions.restaurarDeVenta).toHaveBeenCalledWith(SALE);
    expect(deductions.filas[0]!.status).toBe('pending');
  });
});

/**
 * Lado de la corrida: si un consumo leído como aprobado se anuló (o lo tomó
 * otra corrida) antes de marcarlo aplicado, la colilla lo estaría descontando
 * sin que la deducción quede amarrada a la corrida.
 */
describe('PayrollService.applyDeductionsToRun', () => {
  const runId = nuevoIdDePrueba();
  const ids = [nuevoIdDePrueba(), nuevoIdDePrueba()];

  function servicio(cambiadas: number) {
    const deductions = deduccionesEnMemoria();
    deductions.aplicarACorrida.mockResolvedValue(cambiadas);
    const service = new PayrollService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      deductions as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    return { service: service as any, deductions };
  }

  it('todas tomadas: no deshace nada', async () => {
    const { service, deductions } = servicio(2);
    await service.applyDeductionsToRun(ids, runId, '2026-10');
    expect(deductions.aplicarACorrida).toHaveBeenCalledWith(ids, runId, '2026-10');
    expect(deductions.soltarDeCorrida).not.toHaveBeenCalled();
  });

  it('alguna se escapó: suelta las que tomó esta corrida y lanza 409', async () => {
    const { service, deductions } = servicio(1);

    await expect(
      service.applyDeductionsToRun(ids, runId, '2026-10'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(deductions.soltarDeCorrida).toHaveBeenCalledWith(runId);
  });
});
