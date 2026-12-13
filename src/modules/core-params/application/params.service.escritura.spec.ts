import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ParamsService } from './params.service';
import { SEED_PARAMS } from '../domain/params.constants';
import type { ParametroVersion } from '../domain/parameter';

/** Siembra, alta de claves y versiones nuevas, contra un repositorio simulado. */
describe('ParamsService · siembra, alta y versiones', () => {
  const version = (c: Partial<ParametroVersion>): ParametroVersion => ({
    id: 'x',
    key: 'k',
    label: 'K',
    group: 'general' as never,
    valueType: 'number' as never,
    value: 1,
    sedeId: null,
    effectiveFrom: '2026-01-01',
    system: false,
    ...c,
  });

  let filas: ParametroVersion[];
  let repo: any;
  let service: ParamsService;

  beforeEach(() => {
    filas = [];
    repo = {
      descartarIndiceLegado: vi.fn(async () => undefined),
      // Todo el catálogo ya sembrado salvo lo que cada prueba quite.
      clavesDeSistema: vi.fn(async () => SEED_PARAMS.map((p) => p.key)),
      insertarSemillas: vi.fn(async () => undefined),
      listarGlobales: vi.fn(async () =>
        [...filas].sort((a, b) => a.key.localeCompare(b.key) || b.effectiveFrom.localeCompare(a.effectiveFrom)),
      ),
      existeClave: vi.fn(async (k: string) => filas.some((f) => f.key === k)),
      existeVigencia: vi.fn(async (k: string, d: string) => filas.some((f) => f.key === k && f.effectiveFrom === d)),
      ultimaVersion: vi.fn(
        async (k: string) =>
          filas.filter((f) => f.key === k).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null,
      ),
      crear: vi.fn(async (v: any) => {
        filas.push(version({ ...v, id: String(filas.length) }));
      }),
    };
    service = new ParamsService(repo);
  });

  it('siembra solo las claves de sistema que faltan, una sola vez el índice viejo', async () => {
    repo.clavesDeSistema.mockResolvedValue(SEED_PARAMS.slice(1).map((p) => p.key));
    await service.list();
    await service.list();
    expect(repo.descartarIndiceLegado).toHaveBeenCalledTimes(1);
    const [filas1] = repo.insertarSemillas.mock.calls[0];
    expect(filas1).toHaveLength(1);
    expect(filas1[0]).toMatchObject({ key: SEED_PARAMS[0]!.key, effectiveFrom: '2026-01-01', sedeId: null, system: true });
  });

  it('list agrupa por clave y distingue la vigente de la programada', async () => {
    filas.push(
      version({ key: 'a.x', value: 1, effectiveFrom: '2020-01-01' }),
      version({ key: 'a.x', value: 2, effectiveFrom: '2999-01-01', note: 'futuro' }),
    );
    const [v] = await service.list();
    expect(v!.current).toMatchObject({ value: 1, effectiveFrom: '2020-01-01' });
    expect(v!.history.map((h) => h.upcoming)).toEqual([true, false]);
  });

  it('create: una clave repetida es 400; una nueva no es de sistema y guarda el autor', async () => {
    filas.push(version({ key: 'a.x' }));
    const dto = { key: 'a.y', label: 'Y', group: 'general', valueType: 'number', value: 5, effectiveFrom: '2020-01-01' };
    await expect(service.create({ ...dto, key: 'a.x' } as never)).rejects.toBeInstanceOf(BadRequestException);
    const r = await service.create(dto as never, 'a@b.co');
    expect(repo.crear).toHaveBeenCalledWith(expect.objectContaining({ key: 'a.y', system: false, createdByEmail: 'a@b.co' }));
    expect(r.key).toBe('a.y');
  });

  it('setVersion: hereda etiqueta, grupo y tipo de la última; rechaza clave ausente y fecha repetida', async () => {
    filas.push(version({ key: 'a.x', label: 'Etiqueta', unit: 'días', system: true }));
    await expect(service.setVersion('no.existe', { value: 1, effectiveFrom: '2021-01-01' } as never)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.setVersion('a.x', { value: 1, effectiveFrom: '2026-01-01' } as never)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await service.setVersion('a.x', { value: 9, effectiveFrom: '2020-06-01', note: 'n' } as never, 'u@b.co');
    expect(repo.crear).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'a.x', label: 'Etiqueta', unit: 'días', value: 9, system: true, createdByEmail: 'u@b.co' }),
    );
  });

  it('tieneVigenciaEn consulta por clave y fecha exactas', async () => {
    filas.push(version({ key: 'a.x', effectiveFrom: '2026-01-01' }));
    expect(await service.tieneVigenciaEn('a.x', '2026-01-01')).toBe(true);
    expect(await service.tieneVigenciaEn('a.x', '2026-02-01')).toBe(false);
  });
});
