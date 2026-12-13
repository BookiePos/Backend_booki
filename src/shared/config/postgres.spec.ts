import { describe, expect, it } from 'vitest';
import { esPoolerTransaccion, leerConfigPostgres, OPCIONES_POSTGRES } from './postgres';

const POOLER = 'postgresql://postgres.ref:clave@aws-0-us-west-2.pooler.supabase.com:6543/postgres';
const DIRECTA = 'postgresql://postgres:clave@db.ref.supabase.co:5432/postgres';

describe('leerConfigPostgres', () => {
  it('sin DATABASE_URL Postgres queda apagado (no es obligatoria)', () => {
    expect(leerConfigPostgres({})).toEqual({ url: undefined, urlMigraciones: undefined });
    expect(leerConfigPostgres({ DATABASE_URL: '   ' }).url).toBeUndefined();
  });

  it('migra por la misma URL si no hay DATABASE_URL_MIGRACIONES', () => {
    expect(leerConfigPostgres({ DATABASE_URL: POOLER })).toEqual({ url: POOLER, urlMigraciones: POOLER });
  });

  it('DATABASE_URL_MIGRACIONES manda para migrar', () => {
    const c = leerConfigPostgres({ DATABASE_URL: POOLER, DATABASE_URL_MIGRACIONES: DIRECTA });
    expect(c).toEqual({ url: POOLER, urlMigraciones: DIRECTA });
  });

  it('una URL mal escrita detiene el arranque', () => {
    expect(() => leerConfigPostgres({ DATABASE_URL: 'no es url' })).toThrow(/DATABASE_URL no es una URL/);
    expect(() => leerConfigPostgres({ DATABASE_URL: 'mongodb://localhost/x' })).toThrow(/postgres:\/\//);
    expect(() => leerConfigPostgres({ DATABASE_URL: POOLER, DATABASE_URL_MIGRACIONES: 'http://x' })).toThrow(
      /DATABASE_URL_MIGRACIONES/,
    );
  });

  it('el mensaje de error no filtra la contraseña', () => {
    try {
      leerConfigPostgres({ DATABASE_URL: 'mysql://u:secreta@h/db' });
    } catch (err) {
      expect((err as Error).message).not.toContain('secreta');
    }
  });
});

describe('opciones del cliente', () => {
  it('sirven para el pooler en modo transacción', () => {
    expect(OPCIONES_POSTGRES.prepare).toBe(false);
    expect(OPCIONES_POSTGRES.max).toBeLessThanOrEqual(5);
    expect(esPoolerTransaccion(POOLER)).toBe(true);
    expect(esPoolerTransaccion(DIRECTA)).toBe(false);
  });
});
