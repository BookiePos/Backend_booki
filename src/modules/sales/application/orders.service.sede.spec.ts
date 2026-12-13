import { describe, it, expect, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';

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
 * Ítem 3.10 (auditor de permisos): GET /orders/:id leía la cuenta abierta de
 * cualquier sede. Ahora exige la sede de la cuenta, como listar y editar.
 */
describe('OrdersService.getForUser · alcance por sede', () => {
  const sedeA = nuevoIdDePrueba();
  const sedeB = nuevoIdDePrueba();
  const orderId = nuevoIdDePrueba();

  const service = new OrdersService(
    cuentasEnMemoria([cuentaDePrueba({ id: orderId, _id: orderId, sedeId: sedeB })]),
    {} as never,
    {} as never,
    { findOrFail: vi.fn(async (id: string) => ({ id, code: 'B', name: 'Sede B' })) } as never,
    {} as never,
    {} as never,
  );

  const cajero = (sedes: string[]) =>
    ({ userId: 'u', sedeIds: sedes, permissions: ['pos.sell'] }) as unknown as JwtUser;

  it('el cajero de otra sede no la ve', async () => {
    await expect(service.getForUser(orderId, cajero([sedeA]))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('el de la sede sí', async () => {
    const order = await service.getForUser(orderId, cajero([sedeB]));
    expect(order.id).toBe(orderId);
  });
});
