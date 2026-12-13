import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
} from '@nestjs/common';
import { Types } from 'mongoose';

// Mismo patrón que el resto de las pruebas de ventas: neutraliza los decoradores.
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

import { OfflineSalesService } from './offline-sales.service';
import { offlineConflict } from './offline-conflict';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import type { VentaData } from '../domain/venta';
import { ClaveDuplicadaError } from '../domain/repositories/errores';
import {
  conflictosEnMemoria,
  contadoresEnMemoria,
  nuevoIdDePrueba,
  reclamosEnMemoria,
  ventaDePrueba,
  ventasEnMemoria,
} from '../testing/repositorios-en-memoria.test';

const exec = <T>(v: T) => ({ exec: () => Promise.resolve(v) });

/**
 * Sincronización offline (ítem 6.3) con repositorios simulados: qué hace con
 * cada clase de error de la venta y con el candado. La concurrencia real
 * (índices únicos) se prueba en `integracion/ventas-offline.integracion.ts`.
 */
describe('OfflineSalesService.sync', () => {
  const sedeId = nuevoIdDePrueba();
  const resId = nuevoIdDePrueba();
  const turno = nuevoIdDePrueba();
  const user = {
    userId: 'u1',
    email: 'c@x',
    role: 'cashier',
    sedeIds: [sedeId],
    permissions: ['pos.sell'],
  } as unknown as JwtUser;

  let reclamos: ReturnType<typeof reclamosEnMemoria>;
  let ventas: ReturnType<typeof ventasEnMemoria>;
  let sales: any;
  let cajas: any;
  let sesionesCaja: any;
  let conflictos: ReturnType<typeof conflictosEnMemoria>;
  let reservas: any;
  let service: OfflineSalesService;

  /** La reserva que ve el servicio; `creadaHace` en ms. */
  const reserva = (creadaHace = 3_600_000) => ({
    id: resId,
    _id: resId,
    sedeId,
    cajaSessionId: turno,
    userId: 'u1',
    userEmail: 'c@x',
    from: 1,
    to: 10,
    createdAt: new Date(Date.now() - creadaHace),
  });

  const construir = (creadaHace?: number) =>
    new OfflineSalesService(
      contadoresEnMemoria() as never,
      reservas(creadaHace) as never,
      reclamos,
      ventas,
      cajas as never,
      sales as never,
      conflictos,
      {} as never, // stock: solo lo usa la regularización de faltantes
      {} as never, // libro: idem
      sesionesCaja as never,
    );

  const dto = () =>
    ({
      offlineId: '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      reservationId: resId,
      saleNumber: 'FVC-000003',
      soldAt: new Date().toISOString(),
      expectedGrandTotal: 11_900,
      sale: {
        sedeId,
        lines: [{ productId: new Types.ObjectId().toString(), qty: 1 }],
        payment: { method: 'cash', received: 20_000 },
      },
    }) as any;

  beforeEach(() => {
    reclamos = reclamosEnMemoria();
    ventas = ventasEnMemoria();
    conflictos = conflictosEnMemoria();
    const idVenta = nuevoIdDePrueba();
    sales = {
      create: vi.fn().mockResolvedValue({ id: idVenta, _id: idVenta, saleNumber: 'FVC-000003' }),
    };
    // El turno por id (abierto o cerrado) y la constancia offline siguen en el modelo de caja.
    cajas = {
      findOne: vi.fn(() =>
        exec({ _id: turno, status: 'open', openedAt: new Date(Date.now() - 7_200_000) }),
      ),
      updateOne: vi.fn(() => exec({})),
    };
    sesionesCaja = { buscarAbierta: vi.fn(async () => null) };
    reservas = (creadaHace?: number) => ({ buscar: vi.fn(async () => reserva(creadaHace)) });
    service = construir();
  });

  it('registra con el número, la fecha y el turno de la reserva y cierra el candado', async () => {
    const r = await service.sync(dto(), user);
    expect(r.status).toBe('creada');
    const opts = sales.create.mock.calls[0][3].offline;
    expect(opts).toMatchObject({
      saleNumber: 'FVC-000003',
      cajaSessionId: turno,
      expectedGrandTotal: 11_900,
    });
    expect(reclamos.marcarHecho).toHaveBeenCalledWith(dto().offlineId, r.sale.id);
  });

  it('con documento fiscal pedido: no lo emite y marca la venta pendiente de contingencia 07', async () => {
    const documentoFiscal = { alCobrar: vi.fn(async (s: any) => s) };
    (service as any).documentoFiscal = documentoFiscal;
    const d = dto();
    d.sale.documentoFiscal = 'pos_anonimo';
    const r = await service.sync(d, user);
    expect(r.status).toBe('creada');
    expect(documentoFiscal.alCobrar).toHaveBeenCalledWith(expect.anything(), 'pos_anonimo', user, {
      offline: true,
    });
  });

  it('un reenvío de una venta ya registrada la devuelve sin volver a vender', async () => {
    ventas.buscarPorLlave.mockResolvedValue(ventaDePrueba({ sedeId }));
    const r = await service.sync(dto(), user);
    expect(r.status).toBe('duplicada');
    expect(sales.create).not.toHaveBeenCalled();
  });

  it('el UUID de una venta de otra sede no se devuelve', async () => {
    ventas.buscarPorLlave.mockResolvedValue(ventaDePrueba({ sedeId: nuevoIdDePrueba() }));
    await expect(service.sync(dto(), user)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('candado reciente en proceso: EN_PROCESO sin vender', async () => {
    reclamos.buscarPorId.mockResolvedValue({ status: 'processing', createdAt: new Date() } as never);
    await expect(service.sync(dto(), user)).rejects.toMatchObject({
      response: { reason: 'EN_PROCESO' },
    });
    expect(sales.create).not.toHaveBeenCalled();
  });

  it('candado huérfano viejo: se libera y la venta se registra', async () => {
    reclamos.buscarPorId.mockResolvedValue({ status: 'processing', createdAt: new Date(0) } as never);
    const r = await service.sync(dto(), user);
    expect(r.status).toBe('creada');
    expect(reclamos.eliminar).toHaveBeenCalled();
  });

  it('un 4xx de la venta se vuelve RECHAZADA y suelta el candado', async () => {
    sales.create.mockRejectedValue(new BadRequestException('Algo no cuadra'));
    await expect(service.sync(dto(), user)).rejects.toMatchObject({
      response: { reason: 'RECHAZADA', message: 'Algo no cuadra' },
    });
    expect(reclamos.soltarEnProceso).toHaveBeenCalledWith(dto().offlineId);
  });

  it('un conflicto ya clasificado pasa tal cual', async () => {
    sales.create.mockRejectedValue(offlineConflict('SIN_STOCK', 'no hay'));
    await expect(service.sync(dto(), user)).rejects.toMatchObject({
      response: { reason: 'SIN_STOCK' },
    });
  });

  it('un 5xx sube igual (el terminal reintenta después)', async () => {
    sales.create.mockRejectedValue(new InternalServerErrorException('caída'));
    await expect(service.sync(dto(), user)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it('número duplicado por otra venta: NUMERO_USADO', async () => {
    reclamos.tomar.mockRejectedValue(new ClaveDuplicadaError('candado_offline_numero'));
    await expect(service.sync(dto(), user)).rejects.toMatchObject({
      response: { reason: 'NUMERO_USADO' },
    });
  });

  it('mismo UUID tomado entre la consulta y el insert: EN_PROCESO', async () => {
    reclamos.tomar.mockRejectedValue(new ClaveDuplicadaError('candado_offline_uuid'));
    await expect(service.sync(dto(), user)).rejects.toMatchObject({
      response: { reason: 'EN_PROCESO' },
    });
  });

  it('fecha fuera de la reserva: FECHA_INVALIDA', async () => {
    const d = dto();
    d.soldAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
    await expect(service.sync(d, user)).rejects.toMatchObject({
      response: { reason: 'FECHA_INVALIDA' },
    });
  });

  it('sede ajena: 403 antes de mirar nada', async () => {
    const d = dto();
    d.sale.sedeId = nuevoIdDePrueba();
    await expect(service.sync(d, user)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reserva de más de 48 h: FECHA_INVALIDA aunque el reloj diga ahora', async () => {
    service = construir(50 * 3_600_000);
    await expect(service.sync(dto(), user)).rejects.toMatchObject({
      response: { reason: 'FECHA_INVALIDA' },
    });
    expect(sales.create).not.toHaveBeenCalled();
  });

  it('cobro después del cierre del turno de la reserva: FECHA_INVALIDA', async () => {
    cajas.findOne = vi.fn(() =>
      exec({
        _id: turno,
        status: 'closed',
        openedAt: new Date(Date.now() - 7_200_000),
        closedAt: new Date(Date.now() - 1_800_000),
      }),
    );
    const d = dto();
    d.useOpenShift = true;
    await expect(service.sync(d, user)).rejects.toMatchObject({
      response: { reason: 'FECHA_INVALIDA' },
    });
  });

  it('turno de la reserva cerrado + useOpenShift: entra al abierto y deja nota en ese turno', async () => {
    const abierto = nuevoIdDePrueba();
    cajas.findOne = vi.fn(() =>
      exec({
        _id: turno,
        status: 'closed',
        openedAt: new Date(Date.now() - 7_200_000),
        closedAt: new Date(Date.now() + 60_000),
      }),
    );
    sesionesCaja.buscarAbierta.mockResolvedValue({ id: abierto, status: 'open' });
    const d = dto();
    d.useOpenShift = true;
    await service.sync(d, user);
    const opts = sales.create.mock.calls[0][3].offline;
    expect(opts.cajaSessionId).toBe(abierto);
    expect(opts.turnoOrigenId).toBe(turno);
    expect(cajas.updateOne).toHaveBeenCalledWith(
      { _id: new Types.ObjectId(abierto) },
      { $push: { offlineNotes: expect.stringContaining('FVC-000003') } },
    );
  });

  it('registrar con lo cobrado exige autorizar anulaciones', async () => {
    const d = dto();
    d.override = true;
    d.chargedLines = [{ productId: d.sale.lines[0].productId, unitPrice: 11_900 }];
    await expect(service.sync(d, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(sales.create).not.toHaveBeenCalled();
  });

  /** Siembra el conflicto abierto que guardó el servidor. */
  const conflictoAbierto = (campos: Record<string, unknown>) =>
    conflictos.filas.push({ id: campos.id, _id: campos.id, sedeId, status: 'abierto', ...campos } as never);

  it('con permiso, registra con lo guardado en la bandeja del servidor, no con el cuerpo', async () => {
    const guardado = dto();
    guardado.chargedLines = [{ productId: guardado.sale.lines[0].productId, unitPrice: 11_900 }];
    conflictoAbierto({ id: guardado.offlineId, reason: 'TOTAL_DISTINTO', payload: guardado });
    // El cuerpo intenta cobrar a $1 y cambiar el total: se ignora.
    const d = dto();
    d.override = true;
    d.expectedGrandTotal = 1;
    d.chargedLines = [{ productId: d.sale.lines[0].productId, unitPrice: 1 }];
    const jefe = {
      ...user,
      userId: 'u-jefe',
      permissions: ['pos.sell', 'pos.void.authorize'],
    } as JwtUser;
    await service.sync(d, jefe);
    const opts = sales.create.mock.calls[0][3].offline;
    expect(opts.override).toMatchObject({ byUserId: 'u-jefe' });
    expect(opts.chargedPrices).toEqual({ [guardado.sale.lines[0].productId]: 11_900 });
    expect(opts.expectedGrandTotal).toBe(11_900);
    // La venta queda a nombre de quien la cobró (dueño de la reserva).
    expect(opts.cajero).toMatchObject({ userId: 'u1' });
  });

  it('sin conflicto abierto de precio, stock o producto, no hay override', async () => {
    const d = dto();
    d.override = true;
    const jefe = { ...user, permissions: ['pos.sell', 'pos.void.authorize'] } as JwtUser;
    await expect(service.sync(d, jefe)).rejects.toBeInstanceOf(ForbiddenException);
    conflictoAbierto({ id: d.offlineId, reason: 'NUMERO_USADO', payload: d });
    await expect(service.sync(d, jefe)).rejects.toBeInstanceOf(ForbiddenException);
    expect(sales.create).not.toHaveBeenCalled();
  });

  it('con bolsa: el INC de bolsas del comprobante cuenta para cuadrar y pasa a la venta', async () => {
    // Bandeja: plato de $11.900 + 2 bolsas a $0 con $73 de INC cada una = $12.046.
    const guardado = dto();
    const bolsa = new Types.ObjectId().toString();
    guardado.expectedGrandTotal = 12_046;
    guardado.sale.lines.push({ productId: bolsa, qty: 2 });
    guardado.chargedLines = [
      { productId: guardado.sale.lines[0].productId, unitPrice: 11_900 },
      { productId: bolsa, unitPrice: 0, bagTaxUnit: 73 },
    ];
    conflictoAbierto({ id: guardado.offlineId, reason: 'TOTAL_DISTINTO', payload: guardado });
    const jefe = { ...user, permissions: ['pos.sell', 'pos.void.authorize'] } as JwtUser;
    await service.sync({ ...guardado, override: true }, jefe);
    const opts = sales.create.mock.calls[0][3].offline;
    expect(opts.chargedBagTax).toEqual({ [bolsa]: 73 });
    expect(opts.expectedGrandTotal).toBe(12_046);
  });

  it('lo cobrado + propina tiene que sumar el total del comprobante guardado', async () => {
    const guardado = dto();
    guardado.chargedLines = [{ productId: guardado.sale.lines[0].productId, unitPrice: 10_000 }];
    conflictoAbierto({ id: guardado.offlineId, reason: 'TOTAL_DISTINTO', payload: guardado });
    const jefe = { ...user, permissions: ['pos.sell', 'pos.void.authorize'] } as JwtUser;
    await expect(service.sync({ ...guardado, override: true }, jefe)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(sales.create).not.toHaveBeenCalled();
  });

  it('un conflicto queda en la bandeja del servidor; al registrarse se marca resuelto', async () => {
    sales.create.mockRejectedValueOnce(offlineConflict('TOTAL_DISTINTO', 'cambió el precio'));
    await expect(service.sync(dto(), user)).rejects.toMatchObject({
      response: { reason: 'TOTAL_DISTINTO' },
    });
    expect(conflictos.guardarAbierto).toHaveBeenCalledWith(
      dto().offlineId,
      expect.objectContaining({ reason: 'TOTAL_DISTINTO', sedeId }),
    );
    expect(conflictos.filas[0]).toMatchObject({ reason: 'TOTAL_DISTINTO', status: 'abierto' });
    await service.sync(dto(), user);
    expect(conflictos.resolver).toHaveBeenCalledWith(
      dto().offlineId,
      expect.any(String),
      'u1',
      expect.any(Date),
    );
    expect(conflictos.filas[0]).toMatchObject({ status: 'resuelto' });
  });

  it('EN_PROCESO no ensucia la bandeja (es transitorio)', async () => {
    reclamos.buscarPorId.mockResolvedValue({ status: 'processing', createdAt: new Date() } as never);
    await expect(service.sync(dto(), user)).rejects.toBeTruthy();
    expect(conflictos.guardarAbierto).not.toHaveBeenCalled();
  });

  it('la bandeja se lista solo de una sede a la que se tiene acceso', async () => {
    await expect(service.listConflicts(nuevoIdDePrueba(), user)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await service.listConflicts(sedeId, user);
    expect(conflictos.listarAbiertos).toHaveBeenCalledWith(sedeId, 200);
  });

  describe('faltantes de stock autorizados', () => {
    const jefe = { ...user, permissions: ['pos.sell', 'pos.void.authorize'] } as JwtUser;
    const ventaId = nuevoIdDePrueba();
    const inv = nuevoIdDePrueba();
    let stock: any;
    let libro: any;

    const venta = (over: Partial<VentaData> = {}): VentaData =>
      ventaDePrueba({
        id: ventaId,
        _id: ventaId,
        sedeId,
        saleNumber: 'FVC-000003',
        offlineOverride: {
          byUserId: 'u-jefe',
          at: new Date(),
          faltantes: [{ productId: inv, qty: 2, unitCost: 1_000, cost: 2_000, status: 'pendiente' }],
        },
        ...over,
      });

    const construirConStock = () =>
      new OfflineSalesService(
        {} as never,
        {} as never,
        reclamos,
        ventas,
        cajas as never,
        sales as never,
        conflictos,
        stock as never,
        libro as never,
        sesionesCaja as never,
      );

    beforeEach(() => {
      ventas = ventasEnMemoria([venta()]);
      stock = {
        consumeLines: vi.fn().mockResolvedValue([
          { portions: [{ qty: 2, lot: { unitCost: 1_200 } }] },
        ]),
      };
      libro = { postRegularizacionFaltante: vi.fn().mockResolvedValue(true) };
      service = construirConStock();
    });

    /** Siembra otra venta (por omisión, la pendiente) en el repositorio. */
    const sembrar = (v: VentaData) => ventas.filas.splice(0, ventas.filas.length, v);

    it('lista solo lo pendiente de la sede', async () => {
      const r = await service.listFaltantes(sedeId, jefe);
      expect(r).toEqual([
        expect.objectContaining({
          saleNumber: 'FVC-000003',
          faltantes: [{ status: 'pendiente', productId: inv, qty: 2, unitCost: 1_000, cost: 2_000 }],
        }),
      ]);
      await expect(service.listFaltantes(nuevoIdDePrueba(), user)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('regulariza: saca el stock, cierra la puente con el costo real y suelta el candado', async () => {
      const r = await service.regularizarFaltantes(ventaId, jefe);
      expect(r).toEqual({ saleId: ventaId, estimado: 2_000, real: 2_400 });
      expect(stock.consumeLines).toHaveBeenCalledWith(
        'adjust_out',
        sedeId,
        [{ productId: inv, qty: 2 }],
        jefe,
        expect.objectContaining({ reason: 'regularizacion_offline' }),
      );
      expect(libro.postRegularizacionFaltante).toHaveBeenCalledWith(
        expect.objectContaining({ estimado: 2_000, real: 2_400 }),
      );
      expect(ventas.soltarRegularizacion).toHaveBeenLastCalledWith(ventaId);
    });

    it('sin stock: 400, sin asiento y el candado se suelta', async () => {
      stock.consumeLines.mockRejectedValue(new Error('Stock insuficiente'));
      await expect(service.regularizarFaltantes(ventaId, jefe)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(libro.postRegularizacionFaltante).not.toHaveBeenCalled();
      expect(ventas.soltarRegularizacion).toHaveBeenCalledWith(ventaId);
    });

    it('otra regularización en curso o nada pendiente: 400 sin tocar stock', async () => {
      ventas.tomarRegularizacion.mockResolvedValueOnce(null);
      await expect(service.regularizarFaltantes(ventaId, jefe)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      sembrar(venta({ offlineOverride: { byUserId: 'u', at: new Date(), faltantes: [] } }));
      await expect(service.regularizarFaltantes(ventaId, jefe)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(service.regularizarFaltantes('x', jefe)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(stock.consumeLines).not.toHaveBeenCalled();
    });

    /** A qué estados se pasaron los faltantes, en orden. */
    const estados = () => ventas.marcarFaltantes.mock.calls.map((c) => c[2]);

    it('marca `consumiendo` ANTES de sacar stock y `asiento_pendiente` antes del asiento', async () => {
      await service.regularizarFaltantes(ventaId, jefe);
      expect(estados()).toEqual(['consumiendo', 'asiento_pendiente', 'regularizado']);
      const marca = ventas.marcarFaltantes.mock.invocationCallOrder[0]!;
      expect(marca).toBeLessThan(stock.consumeLines.mock.invocationCallOrder[0]!);
    });

    it('el candado tiene TTL de 2 min y solo toma ventas completadas', async () => {
      await service.regularizarFaltantes(ventaId, jefe);
      // La condición «completada y sin candado vigente» vive en el repositorio.
      const [, ahora, antesDe] = ventas.tomarRegularizacion.mock.calls[0]!;
      expect(ahora.getTime() - antesDe.getTime()).toBeGreaterThanOrEqual(119_000);
      sembrar(venta({ status: 'void' }));
      await expect(service.regularizarFaltantes(ventaId, jefe)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('si el asiento no se pudo postear, queda `asiento_pendiente` (no `regularizado`)', async () => {
      libro.postRegularizacionFaltante.mockResolvedValue(false);
      const r = await service.regularizarFaltantes(ventaId, jefe);
      expect(r).toMatchObject({ asientoPendiente: true });
      expect(estados()).toEqual(['consumiendo', 'asiento_pendiente']);
    });

    it('reintento con `asiento_pendiente`: no vuelve a sacar stock, postea con el costo guardado', async () => {
      sembrar(
        venta({
          offlineOverride: {
            byUserId: 'u',
            at: new Date(),
            faltantes: [{ productId: inv, qty: 2, cost: 2_000, realCost: 2_400, status: 'asiento_pendiente' }],
          },
        }),
      );
      const r = await service.regularizarFaltantes(ventaId, jefe);
      expect(stock.consumeLines).not.toHaveBeenCalled();
      expect(libro.postRegularizacionFaltante).toHaveBeenCalledWith(
        expect.objectContaining({ estimado: 2_000, real: 2_400 }),
      );
      expect(r).toMatchObject({ real: 2_400 });
      expect(estados()).toEqual(['regularizado']);
    });

    it('un `consumiendo` huérfano (la petición murió) no se vuelve a sacar: 409 a conciliar', async () => {
      sembrar(
        venta({
          offlineOverride: {
            byUserId: 'u',
            at: new Date(),
            faltantes: [{ productId: inv, qty: 2, cost: 2_000, status: 'consumiendo' }],
          },
        }),
      );
      await expect(service.regularizarFaltantes(ventaId, jefe)).rejects.toMatchObject({
        status: 409,
      });
      expect(stock.consumeLines).not.toHaveBeenCalled();
    });

    it('sin stock: el faltante vuelve a `pendiente`', async () => {
      stock.consumeLines.mockRejectedValue(new Error('Stock insuficiente'));
      await expect(service.regularizarFaltantes(ventaId, jefe)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(estados()).toEqual(['consumiendo', 'pendiente']);
    });
  });
});
