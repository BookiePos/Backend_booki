import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConflictException } from '@nestjs/common';

// SWC emite `Object` como metadata de tipo para los @Prop() con uniones de
// literales y @nestjs/mongoose lanza al importar esquemas ajenos que el
// servicio arrastra: neutralizamos decoradores/SchemaFactory para poder
// importar el servicio. Las cuentas van en un repositorio en memoria.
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

import { OrdersService } from './orders.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { cuentaDePrueba, cuentasEnMemoria, nuevoIdDePrueba } from '../testing/repositorios-en-memoria.test';

/**
 * Comportamiento de la guarda de concurrencia en OrdersService.checkout.
 * Se instancia el servicio DIRECTAMENTE con dependencias mockeadas (sin DI de
 * Nest ni Mongo real). El constructor es:
 *   (cuentas, contadores, sesionesCaja, sedes, catalog, sales, documentoFiscal?)
 */
describe('OrdersService.checkout (guarda de concurrencia)', () => {
  const sedeId = nuevoIdDePrueba();
  const orderId = nuevoIdDePrueba();

  const user: JwtUser = {
    userId: 'u1',
    email: 'cajero@erp.local',
    name: 'Cajero',
    sedeIds: [sedeId],
    permissions: [],
  } as unknown as JwtUser;

  const dto = { payment: { method: 'cash' as const } } as any;

  let cuentas: ReturnType<typeof cuentasEnMemoria>;
  let sedes: any;
  let sales: any;
  let service: OrdersService;

  beforeEach(() => {
    cuentas = cuentasEnMemoria([
      cuentaDePrueba({ id: orderId, _id: orderId, sedeId, lines: [{ productId: nuevoIdDePrueba(), qty: 2 } as never] }),
    ]);
    sedes = { findOrFail: vi.fn(async (id: string) => ({ id, code: 'S1', name: 'Sede 1' })) };
    sales = { create: vi.fn().mockResolvedValue({ id: nuevoIdDePrueba(), _id: nuevoIdDePrueba() }) };
    service = new OrdersService(cuentas, {} as any, {} as any, sedes, {} as any, sales);
  });

  it('lanza ConflictException y NO crea la venta si el flip open→closed devuelve null', async () => {
    // Otro proceso ya cobró: la toma condicional no encuentra la cuenta abierta.
    cuentas.tomarCobro.mockResolvedValueOnce(null);

    await expect(service.checkout(orderId, dto, user)).rejects.toBeInstanceOf(ConflictException);
    expect(sales.create).not.toHaveBeenCalled();
    // No debe intentar enlazar ninguna venta.
    expect(cuentas.enlazarVenta).not.toHaveBeenCalled();
  });

  it('camino feliz: crea la venta una vez y enlaza el saleId a la cuenta cerrada', async () => {
    const saleId = nuevoIdDePrueba();
    sales.create.mockResolvedValue({ id: saleId, _id: saleId });

    const result = await service.checkout(orderId, dto, user);

    expect(sales.create).toHaveBeenCalledTimes(1);
    // Se enlaza el saleId: `saleId` guarda la última venta porque ya lo leen
    // las pantallas; `saleIds` las acumula todas, que es lo que importa cuando
    // la cuenta se dividió entre varios.
    expect(cuentas.enlazarVenta).toHaveBeenCalledTimes(1);
    expect(cuentas.enlazarVenta).toHaveBeenCalledWith(orderId, saleId);
    expect(cuentas.filas[0]).toMatchObject({ status: 'closed', saleId, saleIds: [saleId] });
    expect(result).toMatchObject({ id: saleId });
  });

  it('si sales.create lanza: revierte la cuenta a open y propaga el error', async () => {
    const boom = new Error('inventario insuficiente');
    sales.create.mockRejectedValue(boom);

    await expect(service.checkout(orderId, dto, user)).rejects.toBe(boom);

    // Se libera la cuenta (status open) para reintentar el cobro.
    expect(cuentas.devolverCobro).toHaveBeenCalledTimes(1);
    expect(cuentas.devolverCobro.mock.calls[0]![0]).toBe(orderId);
    expect(cuentas.filas[0]!.status).toBe('open');
    expect(cuentas.filas[0]!.closedAt).toBeUndefined();
    expect(cuentas.enlazarVenta).not.toHaveBeenCalled();
  });
});

/**
 * Documento fiscal al liquidar la cuenta (PR 7B): se pide DESPUÉS de crear y
 * enlazar la venta, y nunca revierte el cobro.
 */
describe('OrdersService.checkout · documento fiscal', () => {
  const sedeId = nuevoIdDePrueba();
  const orderId = nuevoIdDePrueba();
  const user = { userId: 'u1', email: 'c@x.co', sedeIds: [sedeId], permissions: ['pos.sell'] } as unknown as JwtUser;

  let cuentas: ReturnType<typeof cuentasEnMemoria>;
  let sales: any;
  let documentoFiscal: any;
  let orden: string[];
  let service: OrdersService;

  beforeEach(() => {
    orden = [];
    cuentas = cuentasEnMemoria([
      cuentaDePrueba({ id: orderId, _id: orderId, sedeId, lines: [{ productId: nuevoIdDePrueba(), qty: 1 } as never] }),
    ]);
    const enlazar = cuentas.enlazarVenta.getMockImplementation()!;
    cuentas.enlazarVenta.mockImplementation(async (...a: Parameters<typeof enlazar>) => {
      orden.push('enlazar');
      return enlazar(...a);
    });
    sales = { create: vi.fn(async () => (orden.push('venta'), { id: nuevoIdDePrueba(), _id: nuevoIdDePrueba() })) };
    documentoFiscal = {
      alCobrar: vi.fn(async (sale: any) => {
        orden.push('documento');
        return Object.assign(sale, { documentoFiscal: { estado: 'emitido' } });
      }),
    };
    const sedes = { findOrFail: vi.fn(async (id: string) => ({ id, code: 'S1', name: 'Sede 1' })) };
    service = new OrdersService(cuentas, {} as any, {} as any, sedes as any, {} as any, sales, documentoFiscal);
  });

  it('pide el documento después de crear y enlazar la venta, y lo devuelve en la respuesta', async () => {
    const r: any = await service.checkout(
      orderId,
      { payment: { method: 'cash' }, documentoFiscal: 'pos_anonimo' } as any,
      user,
    );
    expect(orden).toEqual(['venta', 'enlazar', 'documento']);
    expect(documentoFiscal.alCobrar).toHaveBeenCalledWith(expect.anything(), 'pos_anonimo', user);
    expect(r.documentoFiscal).toEqual({ estado: 'emitido' });
  });

  it('sin documentoFiscal en el DTO no se pide nada (compatible con el Frontend actual)', async () => {
    await service.checkout(orderId, { payment: { method: 'cash' } } as any, user);
    expect(documentoFiscal.alCobrar).toHaveBeenCalledWith(expect.anything(), undefined, user);
  });

  it('si la venta falla no se pide documento', async () => {
    sales.create.mockRejectedValue(new Error('sin stock'));
    await expect(
      service.checkout(orderId, { payment: { method: 'cash' }, documentoFiscal: 'fev' } as any, user),
    ).rejects.toThrow('sin stock');
    expect(documentoFiscal.alCobrar).not.toHaveBeenCalled();
  });
});
