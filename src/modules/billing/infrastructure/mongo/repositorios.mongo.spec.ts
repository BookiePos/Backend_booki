import { describe, expect, it, vi } from 'vitest';

vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: { createForClass: () => ({ index: () => undefined, pre: () => undefined }) },
  };
});

import { MetodoPagoMongoRepository } from './metodo-pago.mongo-repository';
import { PagoMongoRepository } from './pago.mongo-repository';
import { SuscripcionMongoRepository } from './suscripcion.mongo-repository';

const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });
const doc = <T extends object>(campos: T) => ({ ...campos, toObject: () => ({ ...campos }) });

describe('SuscripcionMongoRepository', () => {
  it('actualizar: undefined no toca, null quita el campo, el resto va en $set', async () => {
    const updateOne = vi.fn(() => exec({ modifiedCount: 1 }));
    await new SuscripcionMongoRepository({ updateOne } as any).actualizar('s1', {
      status: 'canceled',
      nextChargeAt: null,
      canceledAt: undefined,
    });
    expect(updateOne).toHaveBeenCalledWith(
      { _id: 's1' },
      { $set: { status: 'canceled' }, $unset: { nextChargeAt: '' } },
    );
  });

  it('actualizar sin cambios no escribe', async () => {
    const updateOne = vi.fn();
    await new SuscripcionMongoRepository({ updateOne } as any).actualizar('s1', { accessEndedAt: undefined });
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('guardarAlta hace upsert por empresa y entrega datos planos con id', async () => {
    const findOneAndUpdate = vi.fn(async () => doc({ _id: 's1', businessId: 'b1', status: 'pending' }));
    const r = await new SuscripcionMongoRepository({ findOneAndUpdate } as any).guardarAlta('b1', {
      plan: 'control',
      billingCycle: 'monthly',
      addOns: {},
      paymentSourceId: 1,
      customerEmail: 'a@b.c',
      amountInCents: 100,
      status: 'pending',
      lastChargeAttemptAt: new Date(),
      failedAttempts: 0,
    });
    const [filtro, datos, opciones] = findOneAndUpdate.mock.calls[0] as any[];
    expect(filtro).toEqual({ businessId: 'b1' });
    expect(datos.businessId).toBe('b1');
    expect(opciones).toEqual({ upsert: true, new: true, setDefaultsOnInsert: true });
    expect(r.id).toBe('s1');
    expect(r._id).toBe('s1');
  });

  it('reservarIntentoDeCobro exige el valor leído; en activas, además el cobro vencido, y adelanta el cobro', async () => {
    const updateOne = vi.fn(() => exec({ modifiedCount: 1 }));
    const repo = new SuscripcionMongoRepository({ updateOne } as any);
    const antes = new Date('2026-01-01');
    const ahora = new Date('2026-02-01');
    const intento = new Date('2026-02-01T00:00:01Z');
    const proximo = new Date('2026-03-01');
    expect(
      await repo.reservarIntentoDeCobro({ id: 's1', status: 'active', lastChargeAttemptAt: antes }, intento, {
        ahora,
        proximoCobro: proximo,
      }),
    ).toBe(true);
    expect(updateOne).toHaveBeenLastCalledWith(
      { _id: 's1', status: 'active', lastChargeAttemptAt: antes, nextChargeAt: { $lte: ahora } },
      { $set: { lastChargeAttemptAt: intento, nextChargeAt: proximo } },
    );

    await repo.reservarIntentoDeCobro({ id: 's2', status: 'past_due' }, intento);
    expect(updateOne).toHaveBeenLastCalledWith(
      { _id: 's2', status: 'past_due', lastChargeAttemptAt: null },
      { $set: { lastChargeAttemptAt: intento } },
    );
  });

  it('reservarIntentoDeCobro devuelve false si otro barrido ya lo reservó', async () => {
    const updateOne = vi.fn(() => exec({ modifiedCount: 0 }));
    const r = await new SuscripcionMongoRepository({ updateOne } as any).reservarIntentoDeCobro(
      { id: 's1', status: 'active' },
      new Date(),
    );
    expect(r).toBe(false);
  });

  it('las listas del barrido filtran como antes', async () => {
    const find = vi.fn(() => exec([]));
    const repo = new SuscripcionMongoRepository({ find } as any);
    const ahora = new Date();
    await repo.listarPorCobrar(ahora);
    await repo.listarEnMora();
    await repo.listarCanceladasSinRetirar(ahora);
    expect(find.mock.calls).toEqual([
      [{ status: 'active', nextChargeAt: { $lte: ahora } }],
      [{ status: 'past_due' }],
      [{ status: 'canceled', accessEndedAt: null, currentPeriodEnd: { $lte: ahora } }],
    ]);
  });
});

describe('PagoMongoRepository', () => {
  it('reservarAplicacion: condiciona a no aplicado, sin reserva viva y sin ser un aprobado del protocolo viejo', async () => {
    const findOneAndUpdate = vi.fn(() => exec(doc({ _id: 'p1', effectsDone: ['plan'] })));
    const ahora = new Date('2026-02-01T00:10:00Z');
    const caducada = new Date('2026-02-01T00:00:00Z');
    const r = await new PagoMongoRepository({ findOneAndUpdate } as any).reservarAplicacion('p1', ahora, caducada, 2);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: 'p1',
        applied: { $ne: true },
        $and: [
          { $or: [{ applyingAt: null }, { applyingAt: { $lte: caducada } }] },
          { $or: [{ status: { $ne: 'approved' } }, { applyVersion: 2 }] },
        ],
      },
      { $set: { status: 'approved', applyingAt: ahora, applyVersion: 2 } },
      { new: true },
    );
    expect(r?.effectsDone).toEqual(['plan']);
  });

  it('reservarAplicacion devuelve null si perdió la reserva', async () => {
    const findOneAndUpdate = vi.fn(() => exec(null));
    expect(await new PagoMongoRepository({ findOneAndUpdate } as any).reservarAplicacion('p1', new Date(), new Date(), 2)).toBeNull();
  });

  it('pasarDePendienteA es una transición atómica desde pending y no aplicado', async () => {
    const findOneAndUpdate = vi.fn(() => exec(doc({ _id: 'p1' })));
    expect(await new PagoMongoRepository({ findOneAndUpdate } as any).pasarDePendienteA('p1', 'declined')).toBe(true);
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'p1', status: 'pending', applied: { $ne: true } },
      { $set: { status: 'declined' } },
      { new: true },
    );
  });

  it('anotarEfecto usa $addToSet; soltarReserva solo suelta la reserva propia; cerrarAplicacion marca aplicado', async () => {
    const updateOne = vi.fn(() => exec({ modifiedCount: 1 }));
    const repo = new PagoMongoRepository({ updateOne } as any);
    const reserva = new Date();
    await repo.anotarEfecto('p1', 'plan');
    await repo.soltarReserva('p1', reserva);
    await repo.cerrarAplicacion('p1');
    expect(updateOne.mock.calls).toEqual([
      [{ _id: 'p1' }, { $addToSet: { effectsDone: 'plan' } }],
      [{ _id: 'p1', applyingAt: reserva }, { $set: { applyingAt: null } }],
      [{ _id: 'p1' }, { $set: { applied: true, applyingAt: null } }],
    ]);
  });

  it('el barrido de pendientes ordena por la última conciliación y limita', async () => {
    const limit = vi.fn(() => exec([]));
    const sort = vi.fn(() => ({ limit }));
    const find = vi.fn(() => ({ sort }));
    const antes = new Date();
    await new PagoMongoRepository({ find } as any).listarPendientesParaConciliar(antes, 100);
    expect(find).toHaveBeenCalledWith({ status: 'pending', wompiTransactionId: { $ne: null }, createdAt: { $lte: antes } });
    expect(sort).toHaveBeenCalledWith({ lastReconcileAt: 1, createdAt: 1 });
    expect(limit).toHaveBeenCalledWith(100);
  });

  it('los aprobados sin terminar son solo los de esta versión del protocolo', async () => {
    const limit = vi.fn(() => exec([]));
    const find = vi.fn(() => ({ sort: () => ({ limit }) }));
    const caducada = new Date();
    await new PagoMongoRepository({ find } as any).listarAprobadosSinTerminar(2, caducada, 100);
    expect(find).toHaveBeenCalledWith({
      status: 'approved',
      applied: { $ne: true },
      applyVersion: 2,
      $or: [{ applyingAt: null }, { applyingAt: { $lte: caducada } }],
    });
  });
});

describe('MetodoPagoMongoRepository', () => {
  it('guardar hace upsert por empresa', async () => {
    const updateOne = vi.fn(() => exec({}));
    await new MetodoPagoMongoRepository({ updateOne } as any).guardar('b1', {
      paymentSourceId: 7,
      customerEmail: 'a@b.c',
      brand: null,
      lastFour: '4242',
    });
    expect(updateOne).toHaveBeenCalledWith(
      { businessId: 'b1' },
      { businessId: 'b1', paymentSourceId: 7, customerEmail: 'a@b.c', brand: null, lastFour: '4242' },
      { upsert: true, setDefaultsOnInsert: true },
    );
  });
});
