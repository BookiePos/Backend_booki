import { is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { mongo } from 'mongoose';
import { ledgerJournalLines } from '../../modules/core-ledger/infrastructure/postgres/core-ledger.schema';
import { users } from '../../modules/core-auth/infrastructure/postgres/core-auth.schema';
import { stockLots } from '../../modules/inventory/infrastructure/postgres/inventory.schema';
import { loginFallos } from '../../modules/control/infrastructure/postgres/control.schema';
import { COPIADORES, validarRegistro } from './registro';
import { filaDirecta, idComoTexto, idDeterminista, normalizar } from './mapeo';
import { leerOpcionesMigracion } from './opciones';
import * as esquema from '../../shared/db/schema';
import { formatearInforme, hayDiferencias } from './informe';
import { buscarSinCopiador } from './sin-copiador';
import type { FuenteMongo } from './tipos';
import { iguales } from './verificacion';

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
    expect(leerOpcionesMigracion(['--todas'])).toEqual({ aplicar: false, aceptarDiferencias: false, sobreExistente: false, alcances: { control: true, empresas: 'todas' }, solo: null, lote: null });
    expect(leerOpcionesMigracion(['--empresa', 'e1', '--aplicar', '--solo', 'users, roles', '--lote', '100'])).toEqual({
      aplicar: true,
      aceptarDiferencias: false,
      sobreExistente: false,
      alcances: { control: false, empresas: 'e1' },
      solo: ['users', 'roles'],
      lote: 100,
    });
    expect(leerOpcionesMigracion(['--control'])?.alcances).toEqual({ control: true, empresas: null });
  });
});

describe('registro', () => {
  const tablasCopiadas = new Set<PgTable>(COPIADORES.flatMap((c) => [c.tabla, ...(c.hijas ?? []).map((h) => h.tabla)]));

  it('no repite nombres', () => {
    expect(() => validarRegistro()).not.toThrow();
    expect(() => validarRegistro([COPIADORES[0]!, COPIADORES[0]!])).toThrow(/repetido/);
  });

  it('toda tabla del esquema tiene copiador (menos la piloto de tenencia)', () => {
    const faltan = (Object.values(esquema) as unknown[])
      .filter((t): t is PgTable => is(t, PgTable))
      .filter((t) => !tablasCopiadas.has(t))
      .map((t) => getTableConfig(t).name);
    expect(faltan).toEqual(['tenancy_probe']);
  });
});

describe('datos que ningún copiador lee', () => {
  const fuente = (docs: Record<string, number>, vistos: Array<[string, unknown]> = []): FuenteMongo =>
    ({
      colecciones: async () => Object.keys(docs),
      contar: async (_b: unknown, c: string, filtro: unknown) => {
        vistos.push([c, filtro]);
        return docs[c]!;
      },
    }) as unknown as FuenteMongo;
  const empresa = { tipo: 'empresa', dbName: 'biz_x' } as const;

  it('reporta la colección desconocida y calla las copiadas, las vacías y las ignoradas', async () => {
    const r = await buscarSinCopiador(fuente({ products: 9, cosa_vieja: 3, vacia: 0, throttle_ventanas: 5 }), empresa, COPIADORES);
    expect(r).toEqual([{ coleccion: 'cosa_vieja', documentos: 3 }]);
  });

  it('en `counters` cuenta solo las claves fuera de todos los filtros', async () => {
    const vistos: Array<[string, unknown]> = [];
    expect(await buscarSinCopiador(fuente({ counters: 2 }, vistos), empresa, COPIADORES)).toEqual([{ coleccion: 'counters', documentos: 2 }]);
    const filtros = COPIADORES.filter((c) => c.coleccion === 'counters').map((c) => c.filtro);
    expect(filtros).toHaveLength(5);
    expect(vistos).toEqual([['counters', { $nor: filtros }]]);
  });

  it('una colección de empresa no cuenta como cubierta en el control', async () => {
    expect(await buscarSinCopiador(fuente({ products: 1 }), { tipo: 'control' }, COPIADORES)).toEqual([{ coleccion: 'products', documentos: 1 }]);
  });

  it('cuenta como diferencia y sale en el informe', () => {
    const i = { alcance: 'x', aplicado: false, copias: [], verificaciones: [], sinCopiador: [{ coleccion: 'cosa_vieja', documentos: 3 }] };
    expect(hayDiferencias([i])).toBe(true);
    expect(hayDiferencias([{ ...i, sinCopiador: [] }])).toBe(false);
    expect(formatearInforme(i)).toContain('cosa_vieja: 3 documento(s)');
  });
});

describe('avisos: lo que se copia pero hay que revisar', () => {
  const recoger = (fn: (avisar: (a: string) => void) => void): string[] => {
    const avisos: string[] = [];
    fn((a) => avisos.push(a));
    return avisos;
  };
  const usuario = { _id: new ObjectId(), __v: 0, email: 'a@a.co', passwordHash: 'h', name: 'A', createdAt: new Date(), updatedAt: new Date() };

  it('un campo con valor y sin columna se avisa; null, `__v` y los declarados aparte, no', () => {
    const avisos = recoger((avisar) => filaDirecta(users, { ...usuario, viejo: 1, vacio: null, lista: [1] }, { businessId: EMPRESA, avisar }, { aparte: ['lista'] }));
    expect(avisos).toEqual(['users: el campo «viejo» no tiene columna y no se copia']);
  });

  it('una fecha ausente que tomaría la hora de la copia se avisa', () => {
    const { createdAt: _c, ...sinFecha } = usuario;
    expect(recoger((avisar) => filaDirecta(users, sinFecha, { businessId: EMPRESA, avisar }))).toEqual([
      'users: «createdAt» ausente, queda con la fecha de la copia',
    ]);
  });
});

describe('tolerancia de las sumas', () => {
  it('absorbe el ruido del double, pero nunca un peso, por grande que sea el total', () => {
    expect(iguales(0.1 + 0.2, 0.3)).toBe(true);
    expect(iguales(5_000_000_000, 5_000_000_001)).toBe(false);
  });
});
