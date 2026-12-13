import { describe, it, expect, vi, beforeEach } from 'vitest';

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

import { RegistroPendienteMongoRepository } from './registro-pendiente.mongo-repository';

/**
 * Los candados del alta pendiente: un solo enlace vivo por correo (índice único
 * parcial) y reclamo atómico para que un enlace cree una sola empresa. La forma
 * exacta de los filtros ES la garantía.
 */
describe('RegistroPendienteMongoRepository · candados', () => {
  let model: any;
  let repo: RegistroPendienteMongoRepository;
  const exec = (v: unknown) => ({ exec: () => Promise.resolve(v) });

  beforeEach(() => {
    model = {
      find: vi.fn(() => exec([])),
      findOne: vi.fn(() => exec(null)),
      findOneAndUpdate: vi.fn(() => exec({ id: 'p1', email: 'a@b.co', tipo: 'confirmacion' })),
      updateOne: vi.fn(() => exec({})),
      deleteOne: vi.fn(() => exec({})),
    };
    repo = new RegistroPendienteMongoRepository(model as never);
  });

  const confirmacion = {
    tokenHash: 'h',
    datos: { businessName: 'X' },
    passwordHash: 'bc',
    expiresAt: new Date(2030, 0, 1),
    ultimoEnvioAt: new Date(2029, 0, 1),
    envios: 1,
    envioDiaInicio: new Date(2029, 0, 1),
  };

  it('reemplazar la confirmación hace upsert, reinicia intentos y suelta la marca', async () => {
    await expect(repo.reemplazarConfirmacion('a@b.co', confirmacion)).resolves.toBe(true);

    const [filtro, update, opts] = model.findOneAndUpdate.mock.calls[0];
    expect(filtro).toEqual({ email: 'a@b.co', tipo: 'confirmacion' });
    expect(update.$set.intentosFallidos).toBe(0);
    expect(update.$unset).toEqual({ consumiendoAt: 1 });
    expect(opts).toEqual({ upsert: true });
  });

  it('si otra solicitud ganó la carrera (11000) devuelve false y no lanza', async () => {
    model.findOneAndUpdate.mockImplementation(() => ({
      exec: () => Promise.reject(Object.assign(new Error('dup'), { code: 11000 })),
    }));

    await expect(repo.reemplazarConfirmacion('a@b.co', confirmacion)).resolves.toBe(false);
  });

  it('cualquier otro error se propaga', async () => {
    model.findOneAndUpdate.mockImplementation(() => ({
      exec: () => Promise.reject(new Error('caída')),
    }));

    await expect(repo.reemplazarConfirmacion('a@b.co', confirmacion)).rejects.toThrow('caída');
  });

  it('reclamar solo toma enlaces sin marca o con la marca vencida', async () => {
    const ahora = new Date('2026-12-13T10:00:00Z');
    const vence = new Date('2026-12-13T09:55:00Z');

    await repo.reclamar('h', ahora, vence);

    const [filtro, update, opts] = model.findOneAndUpdate.mock.calls[0];
    expect(filtro).toEqual({
      tokenHash: 'h',
      tipo: 'confirmacion',
      expiresAt: { $gt: ahora },
      $or: [
        { consumiendoAt: { $exists: false } },
        { consumiendoAt: null },
        { consumiendoAt: { $lt: vence } },
      ],
    });
    expect(update).toEqual({ $set: { consumiendoAt: ahora } });
    expect(opts).toEqual({ new: true });
  });

  it('rotar el token va condicionado al token leído: el segundo reenvío pierde', async () => {
    await expect(
      repo.rotarToken('p1', 'viejo', {
        tokenHash: 'nuevo',
        ultimoEnvioAt: new Date(),
        envios: 2,
        envioDiaInicio: new Date(),
      }),
    ).resolves.toBe(true);
    expect(model.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: 'p1', tokenHash: 'viejo' });

    model.findOneAndUpdate.mockReturnValue(exec(null));
    await expect(
      repo.rotarToken('p1', 'viejo', {
        tokenHash: 'n2',
        ultimoEnvioAt: new Date(),
        envios: 3,
        envioDiaInicio: new Date(),
      }),
    ).resolves.toBe(false);
  });

  it('el intento fallido se suma con $inc y devuelve el total', async () => {
    model.findOneAndUpdate.mockReturnValue(exec({ intentosFallidos: 4 }));

    await expect(repo.registrarIntentoFallido('p1', 'h')).resolves.toBe(4);

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: 'p1', tokenHash: 'h' },
      { $inc: { intentosFallidos: 1 } },
      { new: true },
    );
  });

  it('soltar quita solo la marca de consumo', async () => {
    await repo.soltar('p1');

    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: 'p1' },
      { $unset: { consumiendoAt: 1 } },
    );
  });
});
