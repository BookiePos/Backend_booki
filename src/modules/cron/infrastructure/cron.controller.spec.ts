import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  InternalServerErrorException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

// Mismo patrón que el resto de specs: los decoradores de @nestjs/mongoose
// revientan al importar esquemas (los schedulers arrastran servicios).
vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return { ...actual, Prop: () => () => undefined, Schema: () => () => undefined };
});

import { CronController } from './cron.controller';
import { secretoDeCronValido } from '../domain/cron-auth';

describe('secretoDeCronValido', () => {
  it('acepta solo «Bearer <secreto>» exacto', () => {
    expect(secretoDeCronValido('Bearer s3cr3t', 's3cr3t')).toBe(true);
    expect(secretoDeCronValido('Bearer otro', 's3cr3t')).toBe(false);
    expect(secretoDeCronValido('s3cr3t', 's3cr3t')).toBe(false);
    expect(secretoDeCronValido(undefined, 's3cr3t')).toBe(false);
  });

  it('sin secreto configurado nada pasa, ni siquiera un «Bearer » vacío', () => {
    expect(secretoDeCronValido('Bearer ', '')).toBe(false);
    expect(secretoDeCronValido('Bearer undefined', undefined)).toBe(false);
  });
});

describe('CronController.diario', () => {
  const ok = { estado: 'ok' };
  const billing = { sweep: vi.fn() };
  const recurrentes = { sweep: vi.fn() };
  const certificados = { barrerVencimientos: vi.fn() };
  const reconsulta = { barrer: vi.fn() };
  const devoluciones = { barrer: vi.fn() };
  const notasColgadas = { barrer: vi.fn() };
  const contingencia = { barrer: vi.fn() };
  const limpieza = { aplica: vi.fn(), barrer: vi.fn() };
  const conSecreto = (secreto?: string) =>
    new CronController(
      { get: () => secreto } as never,
      billing as never,
      recurrentes as never,
      certificados as never,
      { barrer: reconsulta.barrer } as never,
      devoluciones as never,
      notasColgadas as never,
      contingencia as never,
      limpieza as never,
    );

  beforeEach(() => {
    vi.clearAllMocks();
    billing.sweep.mockResolvedValue(ok);
    recurrentes.sweep.mockResolvedValue(ok);
    certificados.barrerVencimientos.mockResolvedValue(ok);
    devoluciones.barrer.mockResolvedValue(ok);
    notasColgadas.barrer.mockResolvedValue(ok);
    contingencia.barrer.mockResolvedValue(ok);
  });

  it('limpia lo vencido solo con el motor Postgres', async () => {
    limpieza.barrer.mockResolvedValue(ok);
    limpieza.aplica.mockReturnValue(false);
    const sin = await conSecreto('s3cr3t').diario('Bearer s3cr3t');
    expect(limpieza.barrer).not.toHaveBeenCalled();
    expect(sin.tareas).not.toHaveProperty('limpieza-vencidos');
    limpieza.aplica.mockReturnValue(true);
    const con = await conSecreto('s3cr3t').diario('Bearer s3cr3t');
    expect(con.tareas['limpieza-vencidos']).toEqual(ok);
  });

  it('corre la alerta de contingencia (Fase 9); una alerta no pone el cron en rojo y un fallo sí', async () => {
    const alerta = { estado: 'ok', detalle: 'alerta: 1 documento(s)', cifras: { vencidas: 1 } };
    contingencia.barrer.mockResolvedValue(alerta);
    const r = await conSecreto('s3cr3t').diario('Bearer s3cr3t');
    expect(contingencia.barrer).toHaveBeenCalledTimes(1);
    expect(r.tareas['contingencia-fe']).toEqual(alerta);
    contingencia.barrer.mockResolvedValue({ estado: 'error', detalle: 'falló en 1 empresa(s)' });
    await expect(conSecreto('s3cr3t').diario('Bearer s3cr3t')).rejects.toThrow();
  });

  it('corre la alerta de notas en draft colgadas (Fase 6C) y una alerta no pone el cron en rojo', async () => {
    const alerta = { estado: 'ok', detalle: 'alerta: 2 nota(s) en draft', cifras: { colgadas: 2 } };
    notasColgadas.barrer.mockResolvedValue(alerta);
    const r = await conSecreto('s3cr3t').diario('Bearer s3cr3t');
    expect(notasColgadas.barrer).toHaveBeenCalledTimes(1);
    expect(r.ok).toBe(true);
    expect(r.tareas['notas-draft-colgadas']).toEqual(alerta);
  });

  it('corre el barrido de devoluciones varadas (N2) y lo reporta', async () => {
    const r = await conSecreto('s3cr3t').diario('Bearer s3cr3t');
    expect(devoluciones.barrer).toHaveBeenCalledTimes(1);
    expect(r.tareas['devoluciones-varadas']).toEqual(ok);
  });

  it('si quedan devoluciones sin terminar, el cron sale en rojo', async () => {
    devoluciones.barrer.mockResolvedValue({ estado: 'error', detalle: '1 devolución(es) siguen en curso' });
    await expect(conSecreto('s3cr3t').diario('Bearer s3cr3t')).rejects.toMatchObject({ status: 500 });
  });

  it('con el secreto correcto corre los dos barridos', async () => {
    const r = await conSecreto('s3cr3t').diario('Bearer s3cr3t');
    expect(r.ok).toBe(true);
    expect(billing.sweep).toHaveBeenCalledTimes(1);
    expect(recurrentes.sweep).toHaveBeenCalledTimes(1);
    expect(certificados.barrerVencimientos).toHaveBeenCalledTimes(1);
    expect(r.tareas['certificados-fe']).toEqual(ok);
  });

  it('sin el secreto correcto responde 401 y no corre nada', async () => {
    await expect(conSecreto('s3cr3t').diario('Bearer adivinado')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(conSecreto('s3cr3t').diario(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(billing.sweep).not.toHaveBeenCalled();
    expect(recurrentes.sweep).not.toHaveBeenCalled();
  });

  it('sin CRON_SECRET en el despliegue queda cerrado (503), no abierto', async () => {
    await expect(conSecreto(undefined).diario('Bearer cualquiera')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(billing.sweep).not.toHaveBeenCalled();
  });

  it('el 503 no le cuenta a quien llama qué falta en el despliegue', async () => {
    const err = await conSecreto(undefined)
      .diario(undefined)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(JSON.stringify((err as ServiceUnavailableException).getResponse())).not.toMatch(
      /CRON_SECRET/,
    );
  });

  it('si un barrido falla responde 500 (rojo en Vercel) y aun así corre el otro', async () => {
    billing.sweep.mockResolvedValue({ estado: 'error', detalle: 'pasarela caída' });

    const err = await conSecreto('s3cr3t')
      .diario('Bearer s3cr3t')
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(InternalServerErrorException);
    expect(recurrentes.sweep).toHaveBeenCalledTimes(1);
    expect((err as InternalServerErrorException).getResponse()).toMatchObject({
      ok: false,
      tareas: { cobros: { estado: 'error', detalle: 'pasarela caída' } },
    });
  });

  it('un barrido omitido (otro en marcha) no es un fallo', async () => {
    recurrentes.sweep.mockResolvedValue({ estado: 'omitido' });

    const r = await conSecreto('s3cr3t').diario('Bearer s3cr3t');

    expect(r.ok).toBe(true);
    expect(r.tareas['gastos-recurrentes']).toEqual({ estado: 'omitido' });
  });
});

describe('CronController.dianReconsulta', () => {
  const reconsulta = { barrer: vi.fn() };
  const conSecreto = (secreto?: string) =>
    new CronController(
      { get: () => secreto } as never,
      { sweep: vi.fn() } as never,
      { sweep: vi.fn() } as never,
      { barrerVencimientos: vi.fn() } as never,
      reconsulta as never,
      { barrer: vi.fn() } as never,
    );

  beforeEach(() => {
    vi.clearAllMocks();
    reconsulta.barrer.mockResolvedValue({ estado: 'ok', cifras: { empresas: 1 } });
  });

  it('con el secreto correcto corre la reconsulta con un plazo global menor a 240 s', async () => {
    const antes = Date.now();
    const r = await conSecreto('s3cr3t').dianReconsulta('Bearer s3cr3t');
    expect(r.ok).toBe(true);
    const { hasta } = reconsulta.barrer.mock.calls[0]![0] as { hasta: number };
    expect(hasta - antes).toBeLessThanOrEqual(240_000 + 50);
  });

  it('secreto ausente o inválido: 401 y no corre nada', async () => {
    await expect(conSecreto('s3cr3t').dianReconsulta(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(conSecreto('s3cr3t').dianReconsulta('Bearer otro')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(reconsulta.barrer).not.toHaveBeenCalled();
  });

  it('sin CRON_SECRET en el despliegue queda cerrado (503)', async () => {
    await expect(conSecreto(undefined).dianReconsulta('Bearer x')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(reconsulta.barrer).not.toHaveBeenCalled();
  });

  it('si la reconsulta falla responde 500; omitida no es fallo', async () => {
    reconsulta.barrer.mockResolvedValue({ estado: 'error', detalle: 'falló en 1 empresa(s)' });
    await expect(conSecreto('s3cr3t').dianReconsulta('Bearer s3cr3t')).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    reconsulta.barrer.mockResolvedValue({ estado: 'omitido' });
    expect((await conSecreto('s3cr3t').dianReconsulta('Bearer s3cr3t')).ok).toBe(true);
  });
});
