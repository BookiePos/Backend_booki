import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';

vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: { createForClass: () => ({ index: () => undefined, pre: () => undefined }) },
  };
});

import { DomicilioMongoRepository } from './domicilio.mongo-repository';
import { ZonaDomicilioMongoRepository } from './zona-domicilio.mongo-repository';

const id = () => new Types.ObjectId();
const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const doc = <T extends object>(campos: T) => ({
  ...campos,
  toObject: () => ({ ...campos }),
  save: vi.fn(async () => undefined),
  markModified: vi.fn(),
});

describe('ZonaDomicilioMongoRepository', () => {
  it('crear guarda sedeId como ObjectId y devuelve ids como cadena', async () => {
    const sedeId = id();
    const model: any = { create: vi.fn(async (d: any) => doc({ _id: id(), ...d })) };
    const r = await new ZonaDomicilioMongoRepository(model).crear({
      sedeId: sedeId.toString(),
      name: 'Laureles',
      fee: 5000,
      active: true,
    });
    expect(model.create.mock.calls[0][0].sedeId.equals(sedeId)).toBe(true);
    expect(r.sedeId).toBe(sedeId.toString());
    expect(r._id).toBe(r.id);
  });

  it('listarDeSede filtra por ObjectId, solo activas si se pide, por tarifa y nombre', async () => {
    const sedeId = id();
    const sort = vi.fn(() => exec([]));
    const model: any = { find: vi.fn(() => ({ sort })) };
    const repo = new ZonaDomicilioMongoRepository(model);

    await repo.listarDeSede(sedeId.toString(), true);
    await repo.listarDeSede(sedeId.toString(), false);

    expect(model.find.mock.calls[0][0].sedeId.equals(sedeId)).toBe(true);
    expect(model.find.mock.calls[0][0].active).toBe(true);
    expect(model.find.mock.calls[1][0].active).toBeUndefined();
    expect(sort).toHaveBeenCalledWith({ fee: 1, name: 1 });
  });

  it('un id inválido no consulta', async () => {
    const model: any = { findById: vi.fn() };
    const repo = new ZonaDomicilioMongoRepository(model);
    expect(await repo.buscarPorId('x')).toBeNull();
    expect(await repo.actualizar('x', { fee: 1 })).toBeNull();
    expect(model.findById).not.toHaveBeenCalled();
  });
});

describe('DomicilioMongoRepository', () => {
  it('listarDelRango filtra con ObjectId, sin anuladas, por rango y estado', async () => {
    const sedeId = id();
    const limit = vi.fn(() => exec([]));
    const sort = vi.fn(() => ({ limit }));
    const model: any = { find: vi.fn(() => ({ sort })) };
    const desde = new Date('2026-12-01T00:00:00');
    const hasta = new Date('2026-12-01T23:59:59');

    await new DomicilioMongoRepository(model).listarDelRango(
      { sedeId: sedeId.toString(), desde, hasta, estado: 'en_camino' },
      500,
    );

    const filtro = model.find.mock.calls[0][0];
    expect(filtro.sedeId.equals(sedeId)).toBe(true);
    expect(filtro.orderType).toBe('domicilio');
    expect(filtro.status).toEqual({ $ne: 'void' });
    expect(filtro.createdAt).toEqual({ $gte: desde, $lte: hasta });
    expect(filtro['delivery.status']).toBe('en_camino');
    expect(sort).toHaveBeenCalledWith({ createdAt: 1 });
    expect(limit).toHaveBeenCalledWith(500);
  });

  it('actualizarEntrega toca solo el bloque delivery y deja zoneId como estaba', async () => {
    const zoneId = id();
    const venta = doc({
      _id: id(),
      sedeId: id(),
      delivery: { zoneId, address: 'Calle 1', status: 'pendiente', failureReason: 'x' } as Record<string, unknown>,
    });
    const model: any = { findById: vi.fn(() => exec(venta)) };

    const r = await new DomicilioMongoRepository(model).actualizarEntrega(String(venta._id), {
      status: 'entregado',
      deliveredAt: new Date(),
      failureReason: null,
    });

    expect(venta.delivery.status).toBe('entregado');
    expect(venta.delivery.failureReason).toBeUndefined();
    expect(venta.delivery.zoneId).toBe(zoneId);
    expect(venta.markModified).toHaveBeenCalledWith('delivery');
    expect(venta.save).toHaveBeenCalledOnce();
    expect(typeof r!.sedeId).toBe('string');
  });

  it('un id inválido no consulta', async () => {
    const model: any = { findById: vi.fn() };
    const repo = new DomicilioMongoRepository(model);
    expect(await repo.buscarVenta('x')).toBeNull();
    expect(await repo.actualizarEntrega('x', { status: 'fallido' })).toBeNull();
    expect(model.findById).not.toHaveBeenCalled();
  });
});
