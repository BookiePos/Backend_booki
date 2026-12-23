import { describe, expect, it } from 'vitest';
import { comoUnidad, sesionDe } from './sesion';

describe('sesionDe', () => {
  it('devuelve la sesión tal cual (la unidad de trabajo de Mongo es la ClientSession)', () => {
    const sesion = { id: 's' } as never;
    expect(sesionDe(comoUnidad(sesion))).toBe(sesion);
    expect(sesionDe(undefined)).toBeUndefined();
  });
});
