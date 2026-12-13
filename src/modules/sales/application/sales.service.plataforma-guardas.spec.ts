import { describe, it, expect, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';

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
import { SaleReturnsService } from './sale-returns.service';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';

/**
 * Ítem 7.5: un pedido de plataforma ya liquidado no se anula (primero se anula
 * la liquidación) y no admite devoluciones del POS (las maneja la plataforma).
 */
describe('Pedido de plataforma · guardas de anulación y devolución', () => {
  const sedeId = new Types.ObjectId();
  const user = {
    userId: 'u1',
    email: 'a@x.co',
    role: 'owner',
    permissions: [],
    sedeIds: [],
  } as unknown as JwtUser;
  const venta = (platform: Record<string, unknown>) => {
    const id = new Types.ObjectId().toString();
    return { id, _id: id, status: 'completed', sedeId: { _id: sedeId.toString() }, platform };
  };

  it('anular un pedido liquidado es 400 y no toca nada más', async () => {
    const ventas = { tomarParaAnular: vi.fn() };
    const devoluciones = { contarDeVenta: vi.fn(async () => 0) };
    const ctor = SalesService as unknown as new (...a: unknown[]) => SalesService;
    const args: unknown[] = Array.from({ length: 21 }, () => ({}));
    args[0] = ventas;
    args[19] = devoluciones;
    const service = new ctor(...args);
    vi.spyOn(service, 'getOrFail').mockResolvedValue(
      venta({ code: 'rappi', externalId: 'R-1', settlementId: new Types.ObjectId().toString() }) as never,
    );
    await expect(service.void(new Types.ObjectId().toString(), user)).rejects.toThrow(
      /ya está liquidado/,
    );
    expect(ventas.tomarParaAnular).not.toHaveBeenCalled();
  });

  it('devolver parte de un pedido de plataforma es 400', async () => {
    const sales = {
      getOrFail: vi.fn().mockResolvedValue(venta({ code: 'didi', externalId: 'D-1' })),
    };
    const ctor = SaleReturnsService as unknown as new (...a: unknown[]) => SaleReturnsService;
    const service = new ctor({}, sales, {}, {}, {}, {});
    await expect(
      service.create(new Types.ObjectId().toString(), { lines: [] } as never, user),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create(new Types.ObjectId().toString(), { lines: [] } as never, user),
    ).rejects.toThrow(/plataforma/);
  });
});
