import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import * as bcrypt from 'bcryptjs';

const CLAVE = 'ClaveFicticia#2026';
const HASH = bcrypt.hashSync(CLAVE, 4);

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

import { RegistrationService } from './registration.service';
import type { RegisterDto } from './dto/register.dto';

/**
 * Ítem 4.11, revisión 2: correo que no sale, reenvío, reclamo atómico del
 * pendiente y compensación de la empresa a medias.
 */
const DTO = {
  businessName: 'Panadería Prueba',
  plan: 'negocio',
  tipoNegocio: 'restaurante',
  ownerName: 'Dueña Prueba',
  ownerEmail: 'duena@ejemplo.com',
  password: 'ClaveFicticia#2026',
} as unknown as RegisterDto;

function makeDeps() {
  const pendientes = {
    findByEmail: vi.fn().mockResolvedValue([]),
    findConfirmacionVigente: vi.fn().mockResolvedValue(null),
    findConfirmacionPorToken: vi.fn().mockResolvedValue(null),
    upsertAviso: vi.fn().mockResolvedValue(undefined),
    reemplazarConfirmacion: vi.fn().mockResolvedValue(true),
    rotarToken: vi.fn().mockResolvedValue(false),
    registrarIntentoFallido: vi.fn().mockResolvedValue(null),
    eliminar: vi.fn().mockResolvedValue(undefined),
    reclamar: vi.fn().mockResolvedValue(null),
    soltar: vi.fn().mockResolvedValue(undefined),
  };
  const directory = {
    exists: vi.fn().mockResolvedValue(false),
    unlink: vi.fn().mockResolvedValue(undefined),
  };
  const businesses = {
    nitExists: vi.fn().mockResolvedValue(false),
    remove: vi.fn().mockResolvedValue(undefined),
    create: vi.fn().mockResolvedValue({
      id: 'biz1',
      dbName: 'biz_biz1',
      plan: 'negocio',
      tipoNegocio: 'restaurante',
    }),
  };
  const roles = { ensureSystemRoles: vi.fn().mockResolvedValue(undefined) };
  const sedes = { create: vi.fn().mockResolvedValue({ id: 'sede1' }) };
  const users = { create: vi.fn().mockResolvedValue({ id: 'u1' }) };
  const auth = {
    issueSession: vi.fn().mockResolvedValue({
      tokens: { accessToken: 'a', refreshToken: 'r' },
      user: { id: 'u1' },
    }),
  };
  const mail = {
    sendConfirmacionRegistro: vi.fn().mockResolvedValue({ sent: true }),
    sendAvisoCuentaExistente: vi.fn().mockResolvedValue({ sent: true }),
  };
  const config = { get: vi.fn().mockReturnValue('https://app.ejemplo.test') };
  return { pendientes, directory, businesses, roles, sedes, users, auth, mail, config };
}

function makeService(d: ReturnType<typeof makeDeps>) {
  return new RegistrationService(
    d.businesses as never,
    d.directory as never,
    d.roles as never,
    d.sedes as never,
    d.users as never,
    d.auth as never,
    d.pendientes as never,
    d.mail as never,
    d.config as never,
  );
}

const hash = (t: string) => createHash('sha256').update(t).digest('hex');

describe('RegistrationService · correo que no sale (4.11 rev. 2)', () => {
  let d: ReturnType<typeof makeDeps>;
  let service: RegistrationService;
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    d = makeDeps();
    service = makeService(d);
    logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('correo nuevo: si el proveedor falla responde 503, sin token en el log, y el pendiente queda', async () => {
    d.mail.sendConfirmacionRegistro.mockResolvedValue({ sent: false, error: 'boom' });
    const err = await service.solicitar(DTO).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.message).toBe('Registro no disponible temporalmente');
    expect(d.pendientes.reemplazarConfirmacion).toHaveBeenCalled();
    expect(d.pendientes.eliminar).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalled();
    const token = d.mail.sendConfirmacionRegistro.mock.calls[0]![0].confirmUrl.split('/').pop();
    const logs = logError.mock.calls.map((c: unknown[]) => String(c[0])).join('\n');
    expect(logs).not.toContain(token);
    expect(JSON.stringify(err.getResponse())).not.toContain(token);
  });

  it('cuenta existente: mismo 503 y mismo mensaje, con el pendiente vigente', async () => {
    d.directory.exists.mockResolvedValue(true);
    d.mail.sendAvisoCuentaExistente.mockResolvedValue({ sent: false, error: 'boom' });
    const err = await service.solicitar(DTO).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.message).toBe('Registro no disponible temporalmente');
    expect(d.pendientes.upsertAviso).toHaveBeenCalled();
    expect(d.pendientes.eliminar).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalled();
  });

  it('fuera de producción el correo simulado cuenta como enviado', async () => {
    d.mail.sendConfirmacionRegistro.mockResolvedValue({ sent: false, simulated: true });
    await expect(service.solicitar(DTO)).resolves.toBeUndefined();
  });
});

describe('RegistrationService · un solo enlace vivo (4.11 rev. 2)', () => {
  it('solicitar reemplaza la confirmación del mismo correo, no crea otro pendiente', async () => {
    const d = makeDeps();
    await makeService(d).solicitar(DTO);
    // El upsert por correo (un solo enlace vivo) lo garantiza el repositorio.
    expect(d.pendientes.reemplazarConfirmacion).toHaveBeenCalledOnce();
    const [email, datos] = d.pendientes.reemplazarConfirmacion.mock.calls[0]!;
    expect(email).toBe('duena@ejemplo.com');
    expect(datos.envios).toBe(1);
  });

  it('una carrera perdida contra el índice único (11000) no es un error', async () => {
    const d = makeDeps();
    // El repositorio traduce el 11000 del índice único en `false`.
    d.pendientes.reemplazarConfirmacion.mockResolvedValue(false);
    await expect(makeService(d).solicitar(DTO)).resolves.toBeUndefined();
    expect(d.mail.sendConfirmacionRegistro).not.toHaveBeenCalled();
  });

  it('con 5 envíos en el día no manda otro', async () => {
    const d = makeDeps();
    d.pendientes.findByEmail.mockResolvedValue([
      { envios: 5, envioDiaInicio: new Date() },
    ]);
    await makeService(d).solicitar(DTO);
    expect(d.mail.sendConfirmacionRegistro).not.toHaveBeenCalled();
    expect(d.pendientes.reemplazarConfirmacion).not.toHaveBeenCalled();
  });
});

describe('RegistrationService · reenviar (4.11 rev. 2)', () => {
  const vigente = (extra: Record<string, unknown> = {}) => ({
    id: 'p1',
    email: 'duena@ejemplo.com',
    tokenHash: hash('viejo'),
    datos: { businessName: 'Panadería Prueba' },
    expiresAt: new Date(Date.now() + 5 * 3_600_000),
    envios: 1,
    envioDiaInicio: new Date(Date.now() - 3_600_000),
    ultimoEnvioAt: new Date(Date.now() - 120_000),
    ...extra,
  });

  it('manda un token nuevo y el anterior queda inválido', async () => {
    const d = makeDeps();
    d.pendientes.findConfirmacionVigente.mockResolvedValue(vigente());
    d.pendientes.rotarToken.mockResolvedValue(true);
    await expect(makeService(d).reenviar(' Duena@Ejemplo.com ')).resolves.toBeUndefined();

    // Condicionado al token leído: el segundo reenvío simultáneo pierde.
    const [id, tokenActual, cambios] = d.pendientes.rotarToken.mock.calls[0]!;
    expect(id).toBe('p1');
    expect(tokenActual).toBe(hash('viejo'));
    const mail = d.mail.sendConfirmacionRegistro.mock.calls[0]![0];
    const token = mail.confirmUrl.split('/registro/confirmar/')[1];
    expect(cambios.tokenHash).toBe(hash(token));
    expect(cambios.tokenHash).not.toBe(hash('viejo'));
    expect(cambios.envios).toBe(2);
    expect(mail.to).toBe('duena@ejemplo.com');
    expect(mail.expiresHours).toBe(5);
  });

  it('sin pendiente responde igual y no envía nada', async () => {
    const d = makeDeps();
    await expect(makeService(d).reenviar('nadie@ejemplo.com')).resolves.toBeUndefined();
    expect(d.mail.sendConfirmacionRegistro).not.toHaveBeenCalled();
  });

  it('1 por minuto: dentro del enfriamiento no envía', async () => {
    const d = makeDeps();
    d.pendientes.findConfirmacionVigente.mockResolvedValue(vigente({ ultimoEnvioAt: new Date() }));
    await makeService(d).reenviar('duena@ejemplo.com');
    expect(d.mail.sendConfirmacionRegistro).not.toHaveBeenCalled();
    expect(d.pendientes.rotarToken).not.toHaveBeenCalled();
  });

  it('5 por día: el sexto no envía; pasadas 24 h la cuenta vuelve a cero', async () => {
    const d = makeDeps();
    d.pendientes.findConfirmacionVigente.mockResolvedValue(vigente({ envios: 5 }));
    await makeService(d).reenviar('duena@ejemplo.com');
    expect(d.mail.sendConfirmacionRegistro).not.toHaveBeenCalled();

    d.pendientes.findConfirmacionVigente.mockResolvedValue(
      vigente({ envios: 5, envioDiaInicio: new Date(Date.now() - 25 * 3_600_000) }),
    );
    d.pendientes.rotarToken.mockResolvedValue(true);
    await makeService(d).reenviar('duena@ejemplo.com');
    expect(d.mail.sendConfirmacionRegistro).toHaveBeenCalledTimes(1);
    expect(d.pendientes.rotarToken.mock.calls[0]![2].envios).toBe(1);
  });

  it('dos reenvíos a la vez: el que pierde la condición del token no envía', async () => {
    const d = makeDeps();
    d.pendientes.findConfirmacionVigente.mockResolvedValue(vigente());
    await makeService(d).reenviar('duena@ejemplo.com'); // rotarToken → false
    expect(d.mail.sendConfirmacionRegistro).not.toHaveBeenCalled();
  });

  it('si el correo no sale responde 503', async () => {
    const d = makeDeps();
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    d.pendientes.findConfirmacionVigente.mockResolvedValue(vigente());
    d.pendientes.rotarToken.mockResolvedValue(true);
    d.mail.sendConfirmacionRegistro.mockResolvedValue({ sent: false, error: 'x' });
    await expect(makeService(d).reenviar('duena@ejemplo.com')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe('RegistrationService · confirmar reclama, no borra primero (4.11 rev. 2)', () => {
  const reclamado = {
    id: 'p1',
    email: 'duena@ejemplo.com',
    passwordHash: HASH,
    datos: { ...DTO, ownerEmail: 'duena@ejemplo.com', password: undefined },
  };

  it('reclama con consumiendoAt que vence y borra el pendiente solo al terminar bien', async () => {
    const d = makeDeps();
    d.pendientes.findConfirmacionPorToken.mockResolvedValue(reclamado);
    d.pendientes.reclamar.mockResolvedValue(reclamado);
    await makeService(d).confirmar('tok', CLAVE);

    // La marca de consumo vence: el reclamo recibe el umbral de 5 minutos.
    const [tokenHash, ahora, venceAntesDe] = d.pendientes.reclamar.mock.calls[0]!;
    expect(tokenHash).toBe(hash('tok'));
    expect(ahora.getTime() - venceAntesDe.getTime()).toBe(5 * 60_000);
    expect(d.pendientes.eliminar).toHaveBeenCalledWith('p1', hash('tok'));
  });

  it('si falla la creación: deshace la empresa, suelta la marca y no borra el pendiente', async () => {
    const d = makeDeps();
    d.pendientes.findConfirmacionPorToken.mockResolvedValue(reclamado);
    d.pendientes.reclamar.mockResolvedValue(reclamado);
    d.sedes.create.mockRejectedValue(new Error('mongo caído'));
    await expect(makeService(d).confirmar('tok', CLAVE)).rejects.toThrow('mongo caído');

    expect(d.directory.unlink).toHaveBeenCalledWith('duena@ejemplo.com', 'biz1');
    expect(d.businesses.remove).toHaveBeenCalledWith('biz1');
    expect(d.pendientes.soltar).toHaveBeenCalledWith('p1');
    expect(d.pendientes.eliminar).not.toHaveBeenCalled();
  });

  it('un conflicto (correo ocupado) también suelta la marca', async () => {
    const d = makeDeps();
    d.pendientes.findConfirmacionPorToken.mockResolvedValue(reclamado);
    d.pendientes.reclamar.mockResolvedValue(reclamado);
    d.directory.exists.mockResolvedValue(true);
    await expect(makeService(d).confirmar('tok', CLAVE)).rejects.toBeInstanceOf(ConflictException);
    expect(d.pendientes.soltar).toHaveBeenCalled();
    expect(d.businesses.create).not.toHaveBeenCalled();
  });
});

describe('RegistrationService · un solo contador diario para los dos caminos (4.11 rev. 3)', () => {
  it('cuenta existente: con 5 envíos en el día no manda el aviso y responde sin error', async () => {
    const d = makeDeps();
    d.directory.exists.mockResolvedValue(true);
    d.pendientes.findByEmail.mockResolvedValue([
      { tipo: 'confirmacion', envios: 5, envioDiaInicio: new Date() },
    ]);
    await expect(makeService(d).solicitar(DTO)).resolves.toBeUndefined();
    expect(d.mail.sendAvisoCuentaExistente).not.toHaveBeenCalled();
  });

  it('correo nuevo con el mismo contador: misma respuesta que el camino de aviso', async () => {
    const d = makeDeps();
    d.pendientes.findByEmail.mockResolvedValue([
      { tipo: 'aviso', envios: 5, envioDiaInicio: new Date() },
    ]);
    await expect(makeService(d).solicitar(DTO)).resolves.toBeUndefined();
    expect(d.mail.sendConfirmacionRegistro).not.toHaveBeenCalled();
  });

  it('el aviso suma al contador y lo conserva 24 h', async () => {
    const d = makeDeps();
    d.directory.exists.mockResolvedValue(true);
    d.pendientes.findByEmail.mockResolvedValue([
      { tipo: 'aviso', envios: 2, envioDiaInicio: new Date(Date.now() - 3_600_000) },
    ]);
    await makeService(d).solicitar(DTO);
    const [email, aviso] = d.pendientes.upsertAviso.mock.calls[0]!;
    expect(email).toBe('duena@ejemplo.com');
    expect(aviso.envios).toBe(3);
    expect(aviso.expiresAt.getTime()).toBeGreaterThan(Date.now() + 20 * 3_600_000);
  });
});

describe('RegistrationService · el atacante no puede fijar la contraseña (4.11 rev. 3)', () => {
  const pendienteDelAtacante = () => ({
    id: 'p1',
    email: 'victima@ejemplo.com',
    passwordHash: bcrypt.hashSync('ClaveDelAtacante#1', 4),
    datos: { ...DTO, ownerEmail: 'victima@ejemplo.com', password: undefined },
  });

  it('la víctima confirma con su contraseña: 400, no crea nada y no consume el pendiente', async () => {
    const d = makeDeps();
    d.pendientes.findConfirmacionPorToken.mockResolvedValue(pendienteDelAtacante());
    d.pendientes.registrarIntentoFallido.mockResolvedValue(1);
    await expect(makeService(d).confirmar('tok', 'ClaveDeLaVictima#2')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(d.businesses.create).not.toHaveBeenCalled();
    expect(d.pendientes.eliminar).not.toHaveBeenCalled();
    // Solo cuenta el intento; no hay reclamo (consumiendoAt).
    expect(d.pendientes.registrarIntentoFallido).toHaveBeenCalledWith('p1', hash('tok'));
    expect(d.pendientes.reclamar).not.toHaveBeenCalled();
  });

  it('al quinto fallo el pendiente se invalida', async () => {
    const d = makeDeps();
    d.pendientes.findConfirmacionPorToken.mockResolvedValue(pendienteDelAtacante());
    d.pendientes.registrarIntentoFallido.mockResolvedValue(5);
    await expect(makeService(d).confirmar('tok', 'mala')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(d.pendientes.eliminar).toHaveBeenCalledWith('p1', hash('tok'));
  });

  it('una solicitud nueva REEMPLAZA la confirmación (el repositorio reinicia los intentos)', async () => {
    const d = makeDeps();
    await makeService(d).solicitar(DTO);
    // El reinicio de `intentosFallidos` va dentro del reemplazo: ver
    // `registro-pendiente.mongo-repository.spec.ts`.
    expect(d.pendientes.reemplazarConfirmacion).toHaveBeenCalledOnce();
  });
});
