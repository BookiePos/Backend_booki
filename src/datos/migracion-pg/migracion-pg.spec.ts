import { describe, expect, it } from 'vitest';
import { mongo } from 'mongoose';
import { ledgerJournalLines } from '../../modules/core-ledger/infrastructure/postgres/core-ledger.schema';
import { users } from '../../modules/core-auth/infrastructure/postgres/core-auth.schema';
import { stockLots } from '../../modules/inventory/infrastructure/postgres/inventory.schema';
import { loginFallos } from '../../modules/control/infrastructure/postgres/control.schema';
import { COPIADORES, validarRegistro } from './registro';
import { filaDirecta, idComoTexto, idDeterminista, normalizar } from './mapeo';
import { leerOpcionesMigracion } from './opciones';

const { ObjectId, Decimal128 } = mongo;
const EMPRESA = 'aaaaaaaaaaaaaaaaaaaaaaaa';

describe('mapeo de documentos Mongo → filas', () => {
  it('ObjectId pasa a hex en profundidad; fechas y textos quedan', () => {
    const id = new ObjectId();
    const fecha = new Date('2026-01-01T00:00:00.000Z');
    expect(normalizar({ a: id, b: [id, 'x'], c: { d: fecha, e: Decimal128.fromString('12.5') } })).toEqual({
      a: id.toHexString(),
      b: [id.toHexString(), 'x'],
      c: { d: fecha, e: 12.5 },
    });
  });

  it('el id sale de _id (hex o cadena) y el determinista es estable, de 24 hex', () => {
    const id = new ObjectId();
    expect(idComoTexto(id)).toBe(id.toHexString());
    expect(idComoTexto('a@a.co')).toBe('a@a.co');
    expect(idDeterminista('renglon', 'x', '0')).toBe(idDeterminista('renglon', 'x', '0'));
    expect(idDeterminista('renglon', 'x', '0')).toMatch(/^[0-9a-f]{24}$/);
    expect(idDeterminista('renglon', 'x', '0')).not.toBe(idDeterminista('renglon', 'x', '1'));
  });

  it('fila de empresa: business_id de la copia, ausentes sin clave (default), identidad omitida', () => {
    const { fila, problemas } = filaDirecta(users, { _id: new ObjectId(), email: 'a@a.co', passwordHash: 'h', name: 'A' }, { businessId: EMPRESA });
    expect(problemas).toEqual([]);
    expect(fila).toMatchObject({ businessId: EMPRESA, email: 'a@a.co' });
    expect('role' in fila).toBe(false); // lo pone el default de la tabla
    const lote = filaDirecta(stockLots, { _id: new ObjectId(), productId: 'p', sedeId: 's', lotCode: 'L', qty: 1, initialQty: 1 }, { businessId: EMPRESA });
    expect('seq' in lote.fila).toBe(false);
  });

  it('lo que no cabe se reporta, no se arregla', () => {
    const r = filaDirecta(users, { _id: new ObjectId(), email: 'a@a.co', name: 'A', active: 'si' }, { businessId: EMPRESA });
    expect(r.problemas).toEqual(expect.arrayContaining(['passwordHash: campo obligatorio ausente', 'active: se esperaba un booleano']));
    const nulo = filaDirecta(ledgerJournalLines, { debit: null }, { businessId: EMPRESA }, { fijas: { id: 'x', entryId: 'e', position: 0 } });
    expect(nulo.problemas).toContain('debit: null en una columna no nula');
    const sinEmpresa = filaDirecta(users, { _id: new ObjectId(), email: 'a', passwordHash: 'h', name: 'A' }, { businessId: null });
    expect(sinEmpresa.problemas[0]).toMatch(/empresa/);
  });

  it('las tablas de control con `_id` de texto lo conservan', () => {
    const { fila } = filaDirecta(loginFallos, { _id: 'a@a.co', hits: 3, hasta: new Date() }, { businessId: null });
    expect(fila).toMatchObject({ id: 'a@a.co', hits: 3 });
  });
});

describe('opciones de la línea de comandos', () => {
  it('exige alcance explícito y rechaza combinaciones ambiguas', () => {
    expect(leerOpcionesMigracion([])).toBeNull();
    expect(leerOpcionesMigracion(['--aplicar'])).toBeNull();
    expect(leerOpcionesMigracion(['--todas', '--empresa', 'x'])).toBeNull();
    expect(leerOpcionesMigracion(['--empresa'])).toBeNull();
    expect(leerOpcionesMigracion(['--todas', '--lote', '0'])).toBeNull();
  });

  it('en seco por defecto; --aplicar escribe', () => {
    expect(leerOpcionesMigracion(['--todas'])).toEqual({ aplicar: false, alcances: { control: true, empresas: 'todas' }, solo: null, lote: null });
    expect(leerOpcionesMigracion(['--empresa', 'e1', '--aplicar', '--solo', 'users, roles', '--lote', '100'])).toEqual({
      aplicar: true,
      alcances: { control: false, empresas: 'e1' },
      solo: ['users', 'roles'],
      lote: 100,
    });
    expect(leerOpcionesMigracion(['--control'])?.alcances).toEqual({ control: true, empresas: null });
  });
});

describe('registro', () => {
  it('declara cada tabla de las tandas 1 y 2 y no repite nombres', () => {
    expect(() => validarRegistro()).not.toThrow();
    expect(() => validarRegistro([COPIADORES[0]!, COPIADORES[0]!])).toThrow(/repetido/);
    const tablas = COPIADORES.flatMap((c) => [c.tabla, ...(c.hijas ?? []).map((h) => h.tabla)]);
    expect(new Set(tablas).size).toBe(26);
  });
});
