import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';

vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: { createForClass: () => ({ index: () => undefined, pre: () => undefined }) },
  };
});

import { RestaurantService } from './restaurant.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { comandasEnMemoria, mesasEnMemoria, nuevoIdDePrueba } from '../testing/restaurante-en-memoria.test';

/**
 * Ciclo de la comanda sobre repositorios en memoria: los totales de la
 * precuenta (el INC va incluido en la carta, la propina va encima), el cierre
 * y la liberación de la mesa. Constructor: (tables, orders, contadores,
 * params, tax, posOrders).
 */
describe('RestaurantService · ciclo de la comanda', () => {
  const sedeId = nuevoIdDePrueba();
  const tableId = nuevoIdDePrueba();
  const orderId = nuevoIdDePrueba();
  const user = {
    userId: 'u1',
    email: 'mesero@erp.local',
    role: 'waiter',
    sedeIds: [sedeId],
    permissions: [],
  } as unknown as JwtUser;

  let tables: ReturnType<typeof mesasEnMemoria>;
  let orders: ReturnType<typeof comandasEnMemoria>;
  let service: RestaurantService;

  beforeEach(() => {
    tables = mesasEnMemoria([{ id: tableId, sedeId, status: 'occupied', currentOrderId: orderId }]);
    orders = comandasEnMemoria([{ id: orderId, sedeId, tableId, status: 'open' }]);
    service = new RestaurantService(tables as never, orders as never, {} as never, {} as never, {} as never, {} as never);
  });

  const productoA = nuevoIdDePrueba();

  it('addItems agrega al final y recalcula la precuenta (INC incluido, propina encima)', async () => {
    const r = await service.addItems(
      orderId,
      { items: [{ productId: productoA, name: 'Bandeja', qty: 2, unitPrice: 54_000 }] } as never,
      user,
    );

    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ productId: productoA, qty: 2, sentToKitchen: false });
    expect(r.subtotal).toBe(108_000);
    // 8 % incluido en el precio: 108.000 - 108.000 / 1,08 = 8.000.
    expect(r.incAmount).toBe(8_000);
    expect(r.tipAmount).toBe(10_800);
    expect(r.total).toBe(118_800);
  });

  it('removeItem quita el ítem por su _id y recalcula; uno enviado a cocina no se quita', async () => {
    const a = await service.addItems(orderId, { items: [{ name: 'Jugo', qty: 1, unitPrice: 10_000 }, { name: 'Pan', qty: 1, unitPrice: 5_000 }] } as never, user);

    const r = await service.removeItem(orderId, a.items[0]!._id, user);
    expect(r.items.map((i) => i.name)).toEqual(['Pan']);
    expect(r.subtotal).toBe(5_000);

    await service.sendToKitchen(orderId, user);
    await expect(service.removeItem(orderId, r.items[0]!._id, user)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.removeItem(orderId, nuevoIdDePrueba(), user)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('sendToKitchen marca todo como enviado y deja la comanda en cocina', async () => {
    await service.addItems(orderId, { items: [{ name: 'Jugo', qty: 1, unitPrice: 10_000 }] } as never, user);

    const r = await service.sendToKitchen(orderId, user);

    expect(r.status).toBe('sent');
    expect(r.sentAt).toBeInstanceOf(Date);
    expect(r.items.every((i) => i.sentToKitchen)).toBe(true);
    // Sin ítems nuevos no hay nada que enviar.
    await expect(service.sendToKitchen(orderId, user)).rejects.toThrow(/No hay ítems nuevos/);
  });

  it('setTip: rechazar la propina la deja en 0 y cambiar la tarifa la recalcula', async () => {
    await service.addItems(orderId, { items: [{ name: 'Jugo', qty: 1, unitPrice: 10_000 }] } as never, user);

    const sin = await service.setTip(orderId, { accepted: false } as never, user);
    expect(sin.tipAccepted).toBe(false);
    expect(sin.tipAmount).toBe(0);
    expect(sin.total).toBe(10_000);

    const con = await service.setTip(orderId, { accepted: true, rate: 15 } as never, user);
    expect(con.tipRate).toBe(15);
    expect(con.tipAmount).toBe(1_500);
    expect(con.total).toBe(11_500);
  });

  it('requestBill pide la cuenta y deja la mesa en bill_requested', async () => {
    await service.addItems(orderId, { items: [{ name: 'Jugo', qty: 1, unitPrice: 10_000 }] } as never, user);

    const r = await service.requestBill(orderId, user);

    expect(r.status).toBe('billed');
    expect(r.billedAt).toBeInstanceOf(Date);
    expect(tables.cambiarEstado).toHaveBeenCalledWith(tableId, 'bill_requested');
  });

  it('closeOrder cierra, recalcula y libera la mesa; una comanda vacía no se cierra', async () => {
    await expect(service.closeOrder(orderId, user)).rejects.toThrow(/vacía/);
    await service.addItems(orderId, { items: [{ name: 'Jugo', qty: 1, unitPrice: 10_000 }] } as never, user);

    const r = await service.closeOrder(orderId, user);

    expect(r.status).toBe('closed');
    expect(r.closedAt).toBeInstanceOf(Date);
    expect(r.total).toBe(11_000);
    expect(tables.liberar).toHaveBeenCalledWith(tableId);
    expect(tables.filas[0]).toMatchObject({ status: 'free', currentOrderId: null });
    // Ya cerrada: no se vuelve a editar.
    await expect(service.addItems(orderId, { items: [{ name: 'X', qty: 1, unitPrice: 1 }] } as never, user)).rejects.toThrow(/cerrada/);
  });

  it('cancelOrder guarda el motivo y libera la mesa; una cerrada no se anula', async () => {
    const r = await service.cancelOrder(orderId, { reason: 'se fueron' } as never, user);
    expect(r).toMatchObject({ status: 'cancelled', cancelReason: 'se fueron' });
    expect(tables.liberar).toHaveBeenCalledWith(tableId);

    orders.filas[0]!.status = 'closed';
    await expect(service.cancelOrder(orderId, { reason: 'x' } as never, user)).rejects.toThrow(/ya cerrada/);
  });

  it('una comanda de otra sede es inaccesible', async () => {
    const otro = { ...user, sedeIds: [nuevoIdDePrueba()] } as JwtUser;
    await expect(service.getOrder(orderId, otro)).rejects.toThrow();
  });
});
