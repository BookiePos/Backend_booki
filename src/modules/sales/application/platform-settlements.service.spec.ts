import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';

// SWC emite `Object` como metadata para los @Prop() con uniones de literales y
// @nestjs/mongoose revienta al importar esquemas ajenos (tesorería, libro).
vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: { createForClass: () => ({ index: () => undefined, pre: () => undefined }) },
  };
});

import { PlatformSettlementsService } from './platform-settlements.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import {
  liquidacionesEnMemoria,
  nuevoIdDePrueba,
  ventaDePrueba,
  ventasEnMemoria,
} from '../testing/repositorios-en-memoria.test';
import type { VentaData } from '../domain/venta';

describe('PlatformSettlementsService · liquidación de plataformas (7.5)', () => {
  const sedeId = nuevoIdDePrueba();
  const s1 = nuevoIdDePrueba();
  const s2 = nuevoIdDePrueba();
  const user = {
    userId: 'u1',
    email: 'dueno@x.co',
    role: 'owner',
    permissions: ['finance.manage'],
    sedeIds: [sedeId],
  } as unknown as JwtUser;

  let ventas: ReturnType<typeof ventasEnMemoria>;
  let liquidaciones: ReturnType<typeof liquidacionesEnMemoria>;
  let ledger: any;
  let treasury: any;
  let service: PlatformSettlementsService;
  let sedes: any;
  let businesses: any;
  /** Responsabilidad fiscal de la sede: por omisión responsable de IVA (descuenta). */
  let sedeFiscal: Record<string, unknown>;

  /** Un pedido de Rappi completado, libre y de la sede. */
  const pedido = (id: string, total: number, deliveryFee: number, accountingDate?: string): VentaData =>
    ventaDePrueba({
      id,
      _id: id,
      sedeId,
      total,
      deliveryFee,
      platform: { code: 'rappi', externalId: `R-${id.slice(-4)}`, ...(accountingDate ? { accountingDate } : {}) },
    });

  function build(opts: { libres?: VentaData[]; reservados?: number } = {}) {
    const libres = opts.libres ?? [pedido(s1, 100_000, 5_000, '2026-10-01'), pedido(s2, 95_000, 0, '2026-10-01')];
    ventas = ventasEnMemoria(libres);
    if (opts.reservados !== undefined) ventas.reservarParaLiquidacion.mockResolvedValueOnce(opts.reservados);
    liquidaciones = liquidacionesEnMemoria();
    ledger = {
      postPlatformSettlement: vi.fn().mockResolvedValue(undefined),
      reversePlatformSettlement: vi.fn().mockResolvedValue(undefined),
    };
    treasury = {
      post: vi.fn().mockResolvedValue(undefined),
      reverse: vi.fn().mockResolvedValue(undefined),
    };
    sedeFiscal = { responsableIva: true };
    sedes = { findOrFail: vi.fn(async () => sedeFiscal) };
    businesses = { findById: vi.fn().mockResolvedValue({ tipoNegocio: 'retail' }) };
    service = new PlatformSettlementsService(ventas, liquidaciones, ledger, treasury, sedes, businesses);
  }

  const dto = (extra: Record<string, unknown> = {}) =>
    ({
      sedeId,
      platform: 'rappi',
      saleIds: [s1, s2],
      received: 160_000,
      commission: 35_000,
      commissionIva: 5_000,
      date: '2026-10-10',
      ...extra,
    }) as never;

  beforeEach(() => build());

  it('cuadra: bruto 200.000 = consignado 160.000 + comisión 35.000 + IVA 5.000', async () => {
    const r = await service.create(dto(), user);
    expect(r.gross).toBe(200_000);
    const a = ledger.postPlatformSettlement.mock.calls[0][0];
    expect(a.gross).toBe(a.received + a.commission + a.commissionIva);
    expect(treasury.post).toHaveBeenCalledWith(
      expect.objectContaining({ sourceType: 'platform_settlement', direction: 'in', amount: 160_000 }),
    );
  });

  it('rechaza una liquidación que no cuadra y no toca pedidos ni libro', async () => {
    await expect(service.create(dto({ received: 150_000 }), user)).rejects.toThrow(
      /No cuadra: faltan/,
    );
    expect(liquidaciones.crear).not.toHaveBeenCalled();
    expect(ventas.reservarParaLiquidacion).not.toHaveBeenCalled();
    expect(ledger.postPlatformSettlement).not.toHaveBeenCalled();
  });

  it('un pedido ya liquidado, anulado o de otra plataforma/sede es 400', async () => {
    build({ libres: [pedido(s1, 100_000, 5_000)] });
    await expect(service.create(dto(), user)).rejects.toBeInstanceOf(BadRequestException);
    expect(ledger.postPlatformSettlement).not.toHaveBeenCalled();
  });

  it('el filtro exige sede, plataforma, completado y sin liquidar', async () => {
    await service.create(dto(), user);
    expect(ventas.listarLibresParaLiquidar).toHaveBeenCalledWith([s1, s2], sedeId, 'rappi');
    // La reserva repite la misma condición dentro de la escritura.
    expect(ventas.reservarParaLiquidacion).toHaveBeenCalledWith([s1, s2], sedeId, 'rappi', expect.any(String));
  });

  it('un pedido ya liquidado no entra a otra liquidación', async () => {
    await service.create(dto(), user);
    await expect(service.create(dto(), user)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('si otra liquidación se adelantó (reserva corta) suelta lo reservado, borra y no postea', async () => {
    build({ reservados: 1 });
    await expect(service.create(dto(), user)).rejects.toBeInstanceOf(ConflictException);
    expect(liquidaciones.eliminar).toHaveBeenCalled();
    expect(ventas.liberarDeLiquidacion).toHaveBeenCalledTimes(1);
    expect(ledger.postPlatformSettlement).not.toHaveBeenCalled();
  });

  it('los ids repetidos no inflan el bruto', async () => {
    const r = await service.create(dto({ saleIds: [s1, s1, s2] }), user);
    expect(r.saleIds).toHaveLength(2);
    expect(r.gross).toBe(200_000);
  });

  it('una sede ajena da 403', async () => {
    await expect(
      service.create(dto({ sedeId: nuevoIdDePrueba() }), {
        ...user,
        role: 'manager',
      } as JwtUser),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(ventas.listarLibresParaLiquidar).not.toHaveBeenCalled();
  });

  it('una fecha futura se rechaza', async () => {
    await expect(service.create(dto({ date: '2999-01-01' }), user)).rejects.toThrow(/futura/);
  });

  it('IVA de la comisión: descontable solo si la sede es responsable de IVA', async () => {
    await service.create(dto(), user);
    expect(ledger.postPlatformSettlement.mock.calls[0][0].ivaDescontable).toBe(true);

    build();
    sedeFiscal = { responsableIva: false };
    sedes.findOrFail.mockImplementation(async () => sedeFiscal);
    await service.create(dto(), user);
    expect(ledger.postPlatformSettlement.mock.calls[0][0].ivaDescontable).toBe(false);
    expect(liquidaciones.crear.mock.calls[0]![0].ivaDescontable).toBe(false);
  });

  it('retenciones y ajuste de precio entran en la ecuación y viajan al asiento', async () => {
    // bruto 200.000 + ajuste 8.000 = 208.000 = 150.000 + 40.000 + 5.000 + (6.000 + 2.000 + 5.000)
    const r = await service.create(
      dto({
        received: 150_000,
        commission: 40_000,
        commissionIva: 5_000,
        retefuente: 6_000,
        reteIca: 2_000,
        reteIva: 5_000,
        ajustePrecio: 8_000,
      }),
      user,
    );
    expect(r.ajustePrecio).toBe(8_000);
    const a = ledger.postPlatformSettlement.mock.calls[0][0];
    expect([a.retefuente, a.reteIca, a.reteIva, a.ajustePrecio]).toEqual([6_000, 2_000, 5_000, 8_000]);
    // Sin el ajuste no cuadra (pedidos libres otra vez: la liquidación anterior los reservó).
    build();
    await expect(
      service.create(
        dto({ received: 150_000, commission: 40_000, commissionIva: 5_000, retefuente: 6_000, reteIca: 2_000, reteIva: 5_000 }),
        user,
      ),
    ).rejects.toThrow(/No cuadra/);
  });

  describe('fecha de la liquidación', () => {
    it('no puede ser anterior al pedido más reciente que cobra', async () => {
      build({
        libres: [pedido(s1, 100_000, 5_000, '2026-10-12'), pedido(s2, 95_000, 0, '2026-10-05')],
      });
      await expect(service.create(dto({ date: '2026-10-10' }), user)).rejects.toThrow(/anterior al pedido más reciente.*2026-10-12/);
      await expect(service.create(dto({ date: '2026-10-12' }), user)).resolves.toBeTruthy();
    });

    it('de un mes anterior se lleva a hoy', async () => {
      build({
        libres: [pedido(s1, 100_000, 5_000, '2020-01-01'), pedido(s2, 95_000, 0, '2020-01-02')],
      });
      const r = await service.create(dto({ date: '2020-01-15' }), user);
      expect(r.date).toBe(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }));
    });
  });

  describe('anular', () => {
    let id: string;
    const base = () => {
      id = nuevoIdDePrueba();
      liquidaciones.filas.push({ id, _id: id, sedeId, status: 'active', platform: 'rappi' } as never);
    };

    it('reversa el asiento, saca la tesorería, libera los pedidos y queda void', async () => {
      base();
      const r = await service.void(id, user);
      expect(r.status).toBe('void');
      expect(ledger.reversePlatformSettlement).toHaveBeenCalledWith(id, 'dueno@x.co');
      expect(treasury.reverse).toHaveBeenCalledWith('platform_settlement', id);
      expect(ventas.liberarDeLiquidacion).toHaveBeenCalledWith(id);
    });

    it('si la reversa del libro falla NO libera los pedidos ni pasa a void', async () => {
      base();
      ledger.reversePlatformSettlement.mockRejectedValue(new Error('libro caído'));
      await expect(service.void(id, user)).rejects.toThrow(/Reintenta/);
      expect(ventas.liberarDeLiquidacion).not.toHaveBeenCalled();
      expect(liquidaciones.marcarAnulada).not.toHaveBeenCalled();
      expect(liquidaciones.filas[0]!.status).toBe('voiding');
    });

    it('si liberar lanza, no queda en void: queda reintentable', async () => {
      base();
      ventas.liberarDeLiquidacion.mockRejectedValueOnce(new Error('base caída'));
      await expect(service.void(id, user)).rejects.toThrow(/Reintenta/);
      expect(liquidaciones.marcarAnulada).not.toHaveBeenCalled();
      // El reintento termina el trabajo.
      const r = await service.void(id, user);
      expect(r.status).toBe('void');
    });

    it('anular una ya anulada es 400 y no reversa otra vez', async () => {
      base();
      liquidaciones.filas[0]!.status = 'void';
      await expect(service.void(id, user)).rejects.toBeInstanceOf(BadRequestException);
      expect(ledger.reversePlatformSettlement).not.toHaveBeenCalled();
    });
  });
});
