import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';

// SWC emite `Object` como metadata de tipo para los @Prop() con uniones de
// literales, y @nestjs/mongoose lanza al no poder inferir el tipo cuando se
// importan los esquemas ajenos (descuentos, cuentas por cobrar): neutralizamos
// decoradores/SchemaFactory para importar el servicio.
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

import { SalesService } from './sales.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import type { VentaData } from '../domain/venta';
import { nuevoIdDePrueba, ventaDePrueba, ventasEnMemoria } from '../testing/repositorios-en-memoria.test';

/**
 * Comportamiento de la anulación atómica en SalesService.void.
 * Se instancia el servicio DIRECTAMENTE con dependencias mockeadas. Solo se
 * mockean los colaboradores que ESTE método toca (ventas, stock, ledger,
 * treasury); el resto son placeholders.
 *
 * Constructor (orden):
 *   ventas, contadores, existencias, sesionesCaja, discountModel,
 *   receivableModel, stock, products, sedes, catalog, priceLists,
 *   deliveryZones, customers, payroll, params, ledgerPosting, treasury, tax,
 *   businesses, devoluciones, movimientosCaja, notas, saldoFavor
 */
describe('SalesService.void (anulación atómica)', () => {
  const sedeId = nuevoIdDePrueba();
  const saleId = nuevoIdDePrueba();
  const saleObjId = new Types.ObjectId(saleId);

  const user: JwtUser = {
    userId: 'u1',
    email: 'cajero@erp.local',
    name: 'Cajero',
    sedeIds: [sedeId],
    permissions: [],
  } as unknown as JwtUser;

  // La venta que devuelve el repositorio, con su sede, un componente y un lote.
  function venta(campos: Partial<VentaData> = {}): VentaData {
    return ventaDePrueba({
      id: saleId,
      _id: saleId,
      sedeId,
      components: [
        {
          productId: nuevoIdDePrueba(),
          sku: 'x',
          name: 'x',
          unit: 'und',
          qty: 3,
          cost: 300,
          consumedLots: [{ lotId: nuevoIdDePrueba(), qty: 3, unitCost: 100 }],
        },
      ],
      lines: [],
      ...campos,
    });
  }

  let ventas: ReturnType<typeof ventasEnMemoria>;
  let receivableModel: any;
  let payroll: any;
  let devoluciones: any;
  let stock: any;
  let ledgerPosting: any;
  let treasury: any;
  let sesionesCaja: any;
  let movimientosCaja: any;
  let service: SalesService;

  const saldoFavor = { revertirConsumo: vi.fn().mockResolvedValue(undefined) };

  /** Siembra la venta que ve la anulación (por omisión, de contado y completada). */
  function sembrar(campos: Partial<VentaData> = {}) {
    ventas.filas.splice(0, ventas.filas.length, venta(campos));
  }

  beforeEach(() => {
    ventas = ventasEnMemoria();
    sembrar();
    // Sin CxC, sin consumo de empleado y sin devoluciones: venta de contado.
    receivableModel = {
      findOneAndUpdate: vi.fn().mockReturnValue({ exec: () => Promise.resolve(null) }),
      findOne: vi.fn().mockReturnValue({ exec: () => Promise.resolve(null) }),
    };
    payroll = { cancelSaleDeduction: vi.fn().mockResolvedValue(undefined) };
    devoluciones = { contarDeVenta: vi.fn().mockResolvedValue(0) };
    stock = { reverseSale: vi.fn().mockResolvedValue(undefined) };
    ledgerPosting = { reverseSale: vi.fn().mockResolvedValue(undefined) };
    treasury = { reverse: vi.fn().mockResolvedValue(undefined) };
    sesionesCaja = { buscarAbierta: vi.fn().mockResolvedValue(null) };
    movimientosCaja = { registrar: vi.fn().mockResolvedValue({}) };

    service = new SalesService(
      ventas,
      {} as any, // contadores
      {} as any, // existencias
      sesionesCaja, // sesionesCaja
      {} as any, // discountModel
      receivableModel, // receivableModel
      stock, // stock
      {} as any, // products
      // sedes: la sede de la venta, que la anulación muestra como la mostraba populate
      { findOrFail: vi.fn(async (id: string) => ({ id, code: 'S1', name: 'Sede 1' })) } as any,
      {} as any, // catalog
      // Sin lista de precios: se cobra el precio de mostrador del catálogo.
      { rulesFor: async () => null } as any, // priceLists
      // Sin domicilio: no hay zona que resolver.
      { refFor: async () => null } as any, // deliveryZones
      {} as any, // customers
      payroll, // payroll
      {} as any, // params
      ledgerPosting, // ledgerPosting
      treasury, // treasury
      {} as any, // tax: sin tenant restaurante no se consulta el INC
      {} as any, // businesses: el giro viene en el contexto o no hay tenant
      devoluciones, // devoluciones
      movimientosCaja, // movimientosCaja
      undefined, // notas
      saldoFavor as never, // saldo a favor (Fase 6C)
    );
  });

  it('lanza y NO revierte stock si el flip status!=void devuelve null (ya anulada)', async () => {
    sembrar({ status: 'void' });

    await expect(service.void(saleId, user)).rejects.toBeInstanceOf(BadRequestException);
    expect(stock.reverseSale).not.toHaveBeenCalled();
    expect(ledgerPosting.reverseSale).not.toHaveBeenCalled();
    expect(treasury.reverse).not.toHaveBeenCalled();
  });

  it('camino feliz: flip exitoso → revierte el stock una sola vez', async () => {
    await service.void(saleId, user);

    expect(stock.reverseSale).toHaveBeenCalledTimes(1);
    const [calledSede] = stock.reverseSale.mock.calls[0];
    expect(calledSede).toBe(sedeId);
    // Los pasos contables/tesorería también corren una sola vez.
    expect(ledgerPosting.reverseSale).toHaveBeenCalledTimes(1);
    expect(treasury.reverse).toHaveBeenCalledTimes(1);
    // Fase 6C: lo que se pagó con saldo a favor vuelve al cliente.
    expect(saldoFavor.revertirConsumo).toHaveBeenCalledWith(saleId);
  });

  // ── 1.6 Anular un fiado ────────────────────────────────────────────────────

  /** Venta a crédito (fiado): la misma venta con `payment.method = 'credit'`. */
  function comoFiado() {
    sembrar({ payment: { method: 'credit' } });
  }

  it('fiado a cliente sin abonos: anula la CxC (solo si sigue sin abonos) y revierte', async () => {
    comoFiado();
    receivableModel.findOneAndUpdate.mockReturnValue({
      exec: () => Promise.resolve({ _id: new Types.ObjectId(), status: 'void' }),
    });

    await service.void(saleId, user);

    expect(receivableModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
    const [filtro, cambio] = receivableModel.findOneAndUpdate.mock.calls[0];
    expect(filtro).toMatchObject({ saleId: saleObjId, paidAmount: 0 });
    expect(cambio).toEqual({ $set: { status: 'void' } });
    // El fiado era de un cliente: la nómina no tiene nada que ver.
    expect(payroll.cancelSaleDeduction).not.toHaveBeenCalled();
    expect(stock.reverseSale).toHaveBeenCalledTimes(1);
    expect(ledgerPosting.reverseSale).toHaveBeenCalledTimes(1);
  });

  it('fiado a cliente CON abonos: rechaza, deshace el flip y no toca stock ni libro', async () => {
    comoFiado();
    // El flip condicional (paidAmount 0) no encuentra nada: la CxC tiene abonos.
    receivableModel.findOne.mockReturnValue({
      exec: () =>
        Promise.resolve({ status: 'partial', amount: 20_000, paidAmount: 5_000 }),
    });

    await expect(service.void(saleId, user)).rejects.toBeInstanceOf(BadRequestException);

    // La venta vuelve a 'completed': la anulación no ocurrió.
    expect(ventas.deshacerAnulacion).toHaveBeenCalledWith(saleId);
    expect(ventas.filas[0]!.status).toBe('completed');
    expect(stock.reverseSale).not.toHaveBeenCalled();
    expect(ledgerPosting.reverseSale).not.toHaveBeenCalled();
    expect(treasury.reverse).not.toHaveBeenCalled();
  });

  it('fiado de empleado ya descontado en nómina: rechaza y deshace el flip', async () => {
    comoFiado();
    payroll.cancelSaleDeduction.mockRejectedValue(
      new BadRequestException('ya se descontó'),
    );

    await expect(service.void(saleId, user)).rejects.toBeInstanceOf(BadRequestException);

    expect(ventas.deshacerAnulacion).toHaveBeenCalledTimes(1);
    expect(stock.reverseSale).not.toHaveBeenCalled();
    expect(ledgerPosting.reverseSale).not.toHaveBeenCalled();
  });

  it('fiado de empleado (sin CxC): cancela el consumo en nómina y revierte', async () => {
    comoFiado();

    await service.void(saleId, user);

    expect(payroll.cancelSaleDeduction).toHaveBeenCalledWith(saleId);
    expect(stock.reverseSale).toHaveBeenCalledTimes(1);
  });

  it('fiado a cliente: si falla la reversa de stock, la CxC vuelve a open y la venta a completed', async () => {
    comoFiado();
    receivableModel.findOneAndUpdate.mockReturnValue({
      exec: () => Promise.resolve({ _id: new Types.ObjectId(), status: 'void' }),
    });
    receivableModel.updateOne = vi
      .fn()
      .mockReturnValue({ exec: () => Promise.resolve({ modifiedCount: 1 }) });
    stock.reverseSale.mockRejectedValue(new Error('producto borrado'));

    await expect(service.void(saleId, user)).rejects.toThrow('producto borrado');

    // Se deshace solo lo que esta anulación anuló, y solo si sigue sin abonos.
    expect(receivableModel.updateOne).toHaveBeenCalledWith(
      { saleId: saleObjId, status: 'void', paidAmount: 0 },
      { $set: { status: 'open' } },
    );
    expect(ventas.deshacerAnulacion).toHaveBeenCalledWith(saleId);
    // El reintento puede volver a anular: no quedó nada a medias en el libro.
    expect(ledgerPosting.reverseSale).not.toHaveBeenCalled();
    expect(treasury.reverse).not.toHaveBeenCalled();
  });

  it('fiado de empleado: si falla la reversa de stock, el consumo vuelve a nómina', async () => {
    comoFiado();
    payroll.restoreSaleDeduction = vi.fn().mockResolvedValue(undefined);
    stock.reverseSale.mockRejectedValue(new Error('sin conexión'));

    await expect(service.void(saleId, user)).rejects.toThrow('sin conexión');

    expect(payroll.restoreSaleDeduction).toHaveBeenCalledWith(saleId);
    expect(ventas.deshacerAnulacion).toHaveBeenCalledTimes(1);
    expect(ledgerPosting.reverseSale).not.toHaveBeenCalled();
  });

  it('venta de contado: si falla la reversa de stock, la venta vuelve a completed', async () => {
    stock.reverseSale.mockRejectedValue(new Error('boom'));

    await expect(service.void(saleId, user)).rejects.toThrow('boom');
    expect(ventas.deshacerAnulacion).toHaveBeenCalledWith(saleId);
    expect(ventas.filas[0]!.status).toBe('completed');
    expect(ledgerPosting.reverseSale).not.toHaveBeenCalled();
  });

  it('venta de contado no toca CxC ni nómina', async () => {
    await service.void(saleId, user);
    expect(receivableModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(payroll.cancelSaleDeduction).not.toHaveBeenCalled();
  });

  // ── 1.7 Anular con devoluciones previas ────────────────────────────────────

  it('venta con devoluciones previas: rechaza ANTES del flip (no revierte de más)', async () => {
    devoluciones.contarDeVenta.mockResolvedValue(1);

    await expect(service.void(saleId, user)).rejects.toBeInstanceOf(BadRequestException);

    expect(devoluciones.contarDeVenta).toHaveBeenCalledWith(saleId);
    expect(ventas.tomarParaAnular).not.toHaveBeenCalled();
    expect(stock.reverseSale).not.toHaveBeenCalled();
    expect(ledgerPosting.reverseSale).not.toHaveBeenCalled();
  });

  it('devolución que entra entre la revisión y el flip: deshace el flip y no revierte nada', async () => {
    // Primera cuenta (antes del flip): 0. Segunda (después): ya hay una.
    devoluciones.contarDeVenta.mockResolvedValueOnce(0).mockResolvedValueOnce(1);

    await expect(service.void(saleId, user)).rejects.toBeInstanceOf(BadRequestException);

    expect(ventas.deshacerAnulacion).toHaveBeenCalledWith(saleId);
    expect(receivableModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(stock.reverseSale).not.toHaveBeenCalled();
    expect(ledgerPosting.reverseSale).not.toHaveBeenCalled();
  });

  // ── 1.12 Anular una venta de un turno cerrado ──────────────────────────────

  describe('venta en efectivo de un turno ya cerrado (ítem 1.12)', () => {
    const turnoCerrado = nuevoIdDePrueba();
    const turnoAbierto = nuevoIdDePrueba();

    function enEfectivo(cajaSessionId: string) {
      sembrar({
        saleNumber: 'FV-000042',
        payment: { method: 'cash' },
        cajaSessionId,
        total: 50_000,
        tip: 5_000,
        deliveryFee: 4_000,
      });
    }

    it('registra la salida del efectivo en la caja abierta de la sede', async () => {
      enEfectivo(turnoCerrado);
      sesionesCaja.buscarAbierta.mockResolvedValue({ id: turnoAbierto, status: 'open' });

      await service.void(saleId, user);

      expect(movimientosCaja.registrar).toHaveBeenCalledTimes(1);
      expect(movimientosCaja.registrar).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: turnoAbierto,
          type: 'out',
          // Lo que el cliente pagó: total + propina + domicilio.
          amount: 59_000,
        }),
      );
    });

    it('sin caja abierta rechaza antes de anular: no toca la venta ni el stock', async () => {
      enEfectivo(turnoCerrado);

      await expect(service.void(saleId, user)).rejects.toBeInstanceOf(ConflictException);
      expect(ventas.tomarParaAnular).not.toHaveBeenCalled();
      expect(stock.reverseSale).not.toHaveBeenCalled();
      expect(movimientosCaja.registrar).not.toHaveBeenCalled();
    });

    it('venta del turno que sigue abierto: el arqueo ya la excluye, no hay movimiento', async () => {
      enEfectivo(turnoAbierto);
      sesionesCaja.buscarAbierta.mockResolvedValue({ id: turnoAbierto, status: 'open' });

      await service.void(saleId, user);

      expect(movimientosCaja.registrar).not.toHaveBeenCalled();
    });
  });

  // ── 6.9 Anular un cobro mixto ──────────────────────────────────────────────

  describe('cobro mixto (ítem 6.9)', () => {
    const turnoCerrado = nuevoIdDePrueba();
    const turnoAbierto = nuevoIdDePrueba();

    function mixta(payments: { method: string; amount: number }[]) {
      sembrar({
        saleNumber: 'FV-000043',
        payment: { method: 'card' },
        payments: payments as never,
        cajaSessionId: turnoCerrado,
        total: 50_000,
        tip: 5_000,
        deliveryFee: 4_000,
      });
    }

    it('turno cerrado: la salida de caja es solo la parte en efectivo', async () => {
      mixta([
        { method: 'card', amount: 39_000 },
        { method: 'cash', amount: 20_000 },
      ]);
      sesionesCaja.buscarAbierta.mockResolvedValue({ id: turnoAbierto, status: 'open' });

      await service.void(saleId, user);

      expect(movimientosCaja.registrar).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: turnoAbierto, type: 'out', amount: 20_000 }),
      );
      // Tesorería: se quitan los movimientos de cada medio bancario.
      expect(treasury.reverse).toHaveBeenCalledWith('sale', [
        saleId,
        `${saleId}:card`,
        `${saleId}:transfer`,
      ]);
      expect(ledgerPosting.reverseSale).toHaveBeenCalledTimes(1);
    });

    it('sin efectivo en el reparto no pide caja abierta ni registra salida', async () => {
      mixta([
        { method: 'card', amount: 39_000 },
        { method: 'transfer', amount: 20_000 },
      ]);
      await service.void(saleId, user);
      expect(sesionesCaja.buscarAbierta).not.toHaveBeenCalled();
      expect(movimientosCaja.registrar).not.toHaveBeenCalled();
    });

    it('con parte fiada: cancela la CxC antes de revertir', async () => {
      mixta([
        { method: 'credit', amount: 39_000 },
        { method: 'card', amount: 20_000 },
      ]);
      receivableModel.findOneAndUpdate.mockReturnValue({
        exec: () => Promise.resolve({ _id: new Types.ObjectId(), status: 'void' }),
      });
      await service.void(saleId, user);
      expect(receivableModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
      expect(stock.reverseSale).toHaveBeenCalledTimes(1);
    });
  });

  describe('venta offline con faltantes de stock (6.3)', () => {
    const conFaltante = (status: string): Partial<VentaData> => ({
      offlineOverride: {
        byUserId: 'u-jefe',
        at: new Date(),
        faltantes: [{ productId: nuevoIdDePrueba(), qty: 1, cost: 4_000, status: status as never }],
      },
    });

    it.each(['regularizado', 'asiento_pendiente', 'consumiendo'])(
      'faltante %s: 409 claro sin tocar la venta',
      async (status) => {
        sembrar(conFaltante(status));
        await expect(service.void(saleId, user)).rejects.toMatchObject({
          status: 409,
        });
        expect(ventas.tomarParaAnular).not.toHaveBeenCalled();
        expect(stock.reverseSale).not.toHaveBeenCalled();
      },
    );

    it('el flip exige que ningún faltante se haya regularizado entre medias', async () => {
      sembrar(conFaltante('pendiente'));
      await service.void(saleId, user);
      expect(ventas.tomarParaAnular.mock.calls[0]![1]).toEqual([
        'consumiendo',
        'asiento_pendiente',
        'regularizado',
      ]);
    });

    it('faltante pendiente: se anula y el faltante queda `anulado`', async () => {
      sembrar(conFaltante('pendiente'));
      await service.void(saleId, user);
      expect(ledgerPosting.reverseSale).toHaveBeenCalledTimes(1);
      expect(ventas.anularFaltantesPendientes).toHaveBeenCalledWith(saleId);
      expect(ventas.filas[0]!.offlineOverride!.faltantes[0]!.status).toBe('anulado');
    });
  });
});
