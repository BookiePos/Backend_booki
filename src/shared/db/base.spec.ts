import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { esIdValido, nuevoId } from './ids';
import { motorDatos, repositorio } from './motor';
import * as schema from './schema';
import { basePrueba, type BasePrueba } from './testing/base-prueba.test';

class RepoMongo {}
class RepoPg {}
const TOKEN = Symbol('Repo');
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';

describe('motor de datos (BD_MOTOR)', () => {
  it('por defecto es mongo', () => {
    expect(motorDatos({})).toBe('mongo');
    expect(motorDatos({ BD_MOTOR: ' Mongo ' })).toBe('mongo');
  });

  it('acepta postgres', () => {
    expect(motorDatos({ BD_MOTOR: 'postgres' })).toBe('postgres');
  });

  it('un valor mal escrito detiene el arranque', () => {
    expect(() => motorDatos({ BD_MOTOR: 'postgre' })).toThrow(/no es válido/);
  });

  it('repositorio() elige la clase según el motor', () => {
    expect(repositorio(TOKEN, RepoMongo, RepoPg, {})).toEqual({ provide: TOKEN, useClass: RepoMongo });
    expect(repositorio(TOKEN, RepoMongo, RepoPg, { BD_MOTOR: 'postgres' })).toEqual({ provide: TOKEN, useClass: RepoPg });
  });
});

describe('nuevoId', () => {
  it('24 hex que empiezan por los segundos Unix, como un ObjectId', () => {
    const id = nuevoId(new Date('2026-12-22T00:00:00Z'));
    expect(esIdValido(id)).toBe(true);
    expect(parseInt(id.slice(0, 8), 16)).toBe(Date.parse('2026-12-22T00:00:00Z') / 1000);
    expect(nuevoId()).not.toBe(nuevoId());
  });

  it('esIdValido rechaza lo que no es 24 hex', () => {
    expect(esIdValido('abc')).toBe(false);
    expect(esIdValido(123)).toBe(false);
    expect(esIdValido('zzzzzzzzzzzzzzzzzzzzzzzz')).toBe(false);
  });
});

describe('arnés PGlite y transacción de control', () => {
  let base: BasePrueba;

  beforeAll(async () => {
    base = await basePrueba();
    // Tabla de control de prueba, con la misma política que da `politicaControl`.
    await base.pg.exec(`
      create table app.control_probe (id text primary key, nombre text);
      alter table app.control_probe enable row level security;
      alter table app.control_probe force row level security;
      create policy control_probe_control on app.control_probe as permissive for all to booki_app using (true) with check (true);
    `);
    await base.db.insert(schema.tenancyProbe).values({ id: nuevoId(), businessId: A, nombre: 'de A' });
    await base.pg.exec(`insert into app.control_probe values ('${nuevoId()}', 'global')`);
  }, 60_000);

  afterAll(() => base?.cerrar());

  it('las tablas de app quedan con RLS forzada', async () => {
    const { rows } = await base.pg.query<{ t: string; f: boolean }>(
      `select c.relname as t, c.relforcerowsecurity as f from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app' and c.relkind = 'r'`,
    );
    expect(rows.every((r) => r.f)).toBe(true);
  });

  it('control() ve las tablas de control pero ninguna fila de empresa', async () => {
    const r = await base.servicio.control(async (tx) => ({
      control: (await tx.execute(sql`select nombre from app.control_probe`)) as unknown as { rows: unknown[] },
      empresa: await tx.select().from(schema.tenancyProbe),
      rol: (await tx.execute(sql`select current_user as rol`)) as unknown as { rows: { rol: string }[] },
    }));
    expect(r.control.rows).toEqual([{ nombre: 'global' }]);
    expect(r.empresa).toEqual([]);
    expect(r.rol.rows[0]?.rol).toBe('booki_app');
  });

  it('withTenant del servicio ve la empresa', async () => {
    const filas = await base.servicio.withTenant(A, (tx) => tx.select().from(schema.tenancyProbe));
    expect(filas.map((f) => f.nombre)).toEqual(['de A']);
  });

  it('vaciar() deja las tablas sin filas', async () => {
    await base.vaciar();
    expect(await base.db.select().from(schema.tenancyProbe)).toEqual([]);
  });
});
