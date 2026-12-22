import { NotImplementedException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { UnidadPg } from '../postgres/unidad-pg';
import { comoUnidad, sesionDe } from './sesion';

describe('sesionDe', () => {
  it('en modo Mongo devuelve la sesión tal cual', () => {
    const sesion = { id: 's' } as never;
    expect(sesionDe(comoUnidad(sesion))).toBe(sesion);
    expect(sesionDe(undefined)).toBeUndefined();
  });

  it('rechaza una unidad de Postgres: un repositorio Mongo no puede ir dentro de esa transacción', () => {
    expect(() => sesionDe(new UnidadPg({} as never) as never)).toThrow(NotImplementedException);
  });
});
