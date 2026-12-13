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

import { PendienteConciliacionMongoRepository } from './pendiente-conciliacion.mongo-repository';

const exec = <T>(valor: T) => ({ exec: () => Promise.resolve(valor) });

describe('PendienteConciliacionMongoRepository', () => {
  it('el pendiente se acumula por (origen, operación): upsert sobre el abierto, sumando intentos', async () => {
    const pendientes: any = { findOneAndUpdate: vi.fn(() => exec(null)) };
    const cuando = new Date('2026-10-14T10:00:00Z');

    await new PendienteConciliacionMongoRepository(pendientes).anotarFallo(
      { sourceType: 'sale', sourceId: 'v-1', operacion: 'post', error: 'x'.repeat(600) },
      cuando,
    );

    const [filtro, update, opciones] = pendientes.findOneAndUpdate.mock.calls[0];
    expect(filtro).toEqual({ sourceType: 'sale', sourceId: 'v-1', operacion: 'post', resuelto: false });
    expect(update.$inc).toEqual({ intentos: 1 });
    expect(update.$set.error).toHaveLength(500);
    expect(update.$set.ultimoFallo).toBe(cuando);
    expect(opciones).toMatchObject({ upsert: true });
  });

  it('pagina los abiertos por _id ascendente, a partir del último visto', async () => {
    const id = new Types.ObjectId();
    const cadena: any = { sort: vi.fn(() => cadena), limit: vi.fn(() => cadena), exec: async () => [] };
    const pendientes: any = { find: vi.fn(() => cadena) };
    const repo = new PendienteConciliacionMongoRepository(pendientes);

    await repo.paginaDeAbiertos(null, 500);
    await repo.paginaDeAbiertos(String(id), 500);

    expect(pendientes.find.mock.calls[0][0]).toEqual({ resuelto: false });
    expect(pendientes.find.mock.calls[1][0]).toEqual({ resuelto: false, _id: { $gt: id } });
    expect(cadena.sort).toHaveBeenCalledWith({ _id: 1 });
    expect(cadena.limit).toHaveBeenCalledWith(500);
  });

  it('lista los abiertos con el último fallo primero y devuelve ids como texto', async () => {
    const id = new Types.ObjectId();
    const cadena: any = {
      sort: vi.fn(() => cadena),
      limit: vi.fn(() => cadena),
      exec: async () => [{ toObject: () => ({ _id: id, sourceType: 'sale', sourceId: 'v', operacion: 'post' }) }],
    };
    const pendientes: any = { find: vi.fn(() => cadena) };

    const r = await new PendienteConciliacionMongoRepository(pendientes).listarAbiertos(100);

    expect(cadena.sort).toHaveBeenCalledWith({ ultimoFallo: -1 });
    expect(cadena.limit).toHaveBeenCalledWith(100);
    expect(r[0]).toMatchObject({ id: String(id), _id: String(id) });
  });

  it('resolver cierra todos los abiertos de ese origen y operación', async () => {
    const pendientes: any = { updateMany: vi.fn(() => exec({})) };
    const cuando = new Date();
    await new PendienteConciliacionMongoRepository(pendientes).resolver('sale', 'v-1', 'reverse', cuando);
    expect(pendientes.updateMany).toHaveBeenCalledWith(
      { sourceType: 'sale', sourceId: 'v-1', operacion: 'reverse', resuelto: false },
      { $set: { resuelto: true, resueltoEn: cuando } },
    );
  });

  it('contarAbiertos cuenta solo los no resueltos', async () => {
    const pendientes: any = { countDocuments: vi.fn(() => exec(3)) };
    expect(await new PendienteConciliacionMongoRepository(pendientes).contarAbiertos()).toBe(3);
    expect(pendientes.countDocuments).toHaveBeenCalledWith({ resuelto: false });
  });
});
