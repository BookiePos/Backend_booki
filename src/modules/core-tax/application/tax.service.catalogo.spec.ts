import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { TaxService } from './tax.service';
import { TaxController } from '../infrastructure/tax.controller';
import { CreateTaxDto, SetTaxRateVersionDto, UpdateTaxDto } from './dto/tax.dto';
import { SEED_TAXES } from '../domain/tax.constants';
import type { TarifaImpuesto } from '../domain/tax-rate';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';

type Fila = TarifaImpuesto;

/**
 * Repositorio en memoria con lo que usa TaxService: búsqueda por código y por
 * `effectiveFrom <= fecha`, y orden por código y vigencia descendente.
 */
function repositorioEnMemoria(filas: Fila[]) {
  const ordenadas = (xs: Fila[]) =>
    [...xs].sort((a, b) =>
      a.code === b.code ? b.effectiveFrom.localeCompare(a.effectiveFrom) : a.code.localeCompare(b.code),
    );
  return {
    filas,
    codigosDeSistema: async () => [...new Set(filas.filter((x) => x.system).map((x) => x.code))],
    insertarSemillas: async (docs: Omit<Fila, 'id'>[]) => {
      filas.push(...docs.map((d, i) => ({ ...d, id: `s${filas.length + i}` })));
    },
    listar: async () => ordenadas(filas),
    buscarVigente: async (code: string, hasta: string) =>
      ordenadas(filas.filter((x) => x.code === code && x.effectiveFrom <= hasta))[0] ?? null,
    existeCodigo: async (code: string) => filas.some((x) => x.code === code),
    existeVigencia: async (code: string, fecha: string) =>
      filas.some((x) => x.code === code && x.effectiveFrom === fecha),
    ultimaVersion: async (code: string) => ordenadas(filas.filter((x) => x.code === code))[0] ?? null,
    crear: async (doc: Omit<Fila, 'id'>) => {
      filas.push({ ...doc, id: `c${filas.length}` });
    },
    actualizarMetadatos: async (code: string, cambios: Partial<Fila>) => {
      const hits = filas.filter((x) => x.code === code);
      hits.forEach((x) => Object.assign(x, cambios));
      return hits.length;
    },
  };
}

/**
 * Ítem 5.3: el catálogo de impuestos. Las tarifas se versionan por fecha y el
 * cálculo redondea a peso; una tarifa futura no se aplica antes de su día.
 */
describe('TaxService · catálogo de impuestos', () => {
  let modelo: ReturnType<typeof repositorioEnMemoria>;
  let service: TaxService;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-15T15:00:00Z'));
    modelo = repositorioEnMemoria([]);
    service = new TaxService(modelo as never);
  });
  afterEach(() => vi.useRealTimers());

  it('la primera consulta siembra los impuestos de ley una sola vez', async () => {
    const lista = await service.list();
    expect(lista.map((t) => t.code)).toEqual(SEED_TAXES.map((t) => t.code).sort());
    await service.list();
    expect(modelo.filas).toHaveLength(SEED_TAXES.length);
  });

  it('una empresa sembrada antes recibe el INC de bolsas, inactivo, sin tocar lo demás', async () => {
    // Empresa con el catálogo viejo (sin INC_BOLSA) y el IVA desactivado a mano.
    await service.list();
    modelo.filas.splice(
      modelo.filas.findIndex((f) => f.code === 'INC_BOLSA'),
      1,
    );
    modelo.filas.find((f) => f.code === 'IVA_19')!.active = false;

    const lista = await service.list();
    const bolsa = lista.find((t) => t.code === 'INC_BOLSA')!;
    expect(bolsa).toMatchObject({ active: false, basis: 'por_unidad', currentRate: 73 });
    expect(lista.find((t) => t.code === 'IVA_19')!.active).toBe(false);
    expect(modelo.filas).toHaveLength(SEED_TAXES.length);
  });

  it('INC de bolsas: $0 mientras no se active y la tarifa vigente al activarlo', async () => {
    expect(await service.bagTaxPerUnit()).toBe(0);
    await service.update('INC_BOLSA', { active: true });
    expect(await service.bagTaxPerUnit()).toBe(73);
    // La tarifa del año siguiente es una vigencia nueva, por unidad también.
    await service.setVersion('INC_BOLSA', { rate: 77, effectiveFrom: '2027-01-01' });
    expect(await service.bagTaxPerUnit('2027-03-01')).toBe(77);
    expect(await service.bagTaxPerUnit()).toBe(73);
    expect((await service.list()).find((t) => t.code === 'INC_BOLSA')!.basis).toBe('por_unidad');
  });

  it('un impuesto por unidad no se calcula como porcentaje de una base', async () => {
    await service.list();
    await expect(service.compute('INC_BOLSA', 10_000)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('una tarifa futura aparece como próxima y no cambia la vigente', async () => {
    await service.list();
    const iva = SEED_TAXES.find((t) => t.kind === 'iva')!;
    const vista = await service.setVersion(iva.code.toLowerCase(), {
      rate: 21,
      effectiveFrom: '2027-01-01',
    });
    expect(vista.currentRate).toBe(iva.rate);
    expect(vista.history[0]).toMatchObject({ rate: 21, upcoming: true });
    expect((await service.compute(iva.code, 100_000, '2027-02-01')).rate).toBe(21);
  });

  it('calcula sobre COP entero y nunca sobre una base negativa', async () => {
    await service.list();
    const c = await service.compute('IVA_19', 10_001);
    expect(c).toMatchObject({ base: 10_001, taxAmount: 1900, total: 11_901, date: '2026-10-15' });
    expect((await service.compute('IVA_19', -500)).total).toBe(0);
    await expect(service.compute('NOEXISTE', 100)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('crea un impuesto propio y no deja repetir el código', async () => {
    const dto = { code: 'ICA_BOG', name: 'ICA Bogotá', kind: 'inc', rate: 1, effectiveFrom: '2026-01-01' };
    const v = await service.create(dto as never, 'dueno@x.co');
    expect(v).toMatchObject({ code: 'ICA_BOG', system: false, currentRate: 1 });
    await expect(service.create(dto as never)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('una vigencia nueva exige que exista el impuesto y no choca con otra del mismo día', async () => {
    await service.list();
    await expect(
      service.setVersion('NADA', { rate: 5, effectiveFrom: '2027-01-01' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.setVersion('IVA_19', { rate: 5, effectiveFrom: '2026-01-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('editar cambia nombre o estado en todas las vigencias', async () => {
    await service.list();
    await service.setVersion('IVA_19', { rate: 21, effectiveFrom: '2027-01-01' });
    const v = await service.update('iva_19', { active: false, name: 'IVA general' });
    expect(v).toMatchObject({ active: false, name: 'IVA general' });
    expect(modelo.filas.filter((f) => f.code === 'IVA_19').every((f) => !f.active)).toBe(true);
    expect((await service.update('IVA_19', {})).code).toBe('IVA_19');
    await expect(service.update('NADA', { active: true })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('el controlador pasa la base como entero y el correo de quien edita', async () => {
    const c = new TaxController(service);
    const user = { email: 'dueno@x.co' } as JwtUser;
    expect((await c.list()).length).toBe(SEED_TAXES.length);
    expect((await c.compute('IVA_19', 'abc')).base).toBe(0);
    await c.create({ code: 'X1', name: 'X', kind: 'inc', rate: 2, effectiveFrom: '2026-01-01' } as never, user);
    await c.setVersion('X1', { rate: 3, effectiveFrom: '2026-06-01' }, user);
    expect((await c.update('X1', { name: 'Y' })).currentRate).toBe(3);
  });
});

describe('DTO de impuestos', () => {
  const props = <T extends object>(clase: new () => T, datos: object) =>
    validateSync(plainToInstance(clase, datos)).map((e) => e.property);

  it('la tarifa va de 0 a 100 y la vigencia es una fecha', () => {
    expect(props(SetTaxRateVersionDto, { rate: 19, effectiveFrom: '2027-01-01' })).toEqual([]);
    expect(props(SetTaxRateVersionDto, { rate: 120, effectiveFrom: '1/1/27' })).toEqual([
      'rate',
      'effectiveFrom',
    ]);
  });

  it('el código va en mayúsculas y el tipo es conocido', () => {
    expect(
      props(CreateTaxDto, { code: 'ica', name: 'x', kind: 'raro', rate: 1, effectiveFrom: '2026-01-01' }),
    ).toEqual(['code', 'kind']);
    expect(props(UpdateTaxDto, { active: 'si' })).toEqual(['active']);
  });
});
