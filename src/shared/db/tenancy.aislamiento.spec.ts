import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbNameForBusiness, TenantContext } from '../tenancy/tenant-context';
import * as schema from './schema';
import { tenantTx, withTenant } from './tenancy';

/**
 * Prueba de aislamiento entre empresas con Postgres real en proceso (PGlite):
 * aplica las migraciones versionadas tal cual y ejercita el camino de la app
 * (`withTenant` → set_config + `set local role booki_app` → RLS).
 *
 * PGlite corre como superusuario `postgres`, que salta RLS: por eso importa
 * que el helper cambie a `booki_app`. El último bloque comprueba que es RLS
 * (y no otra cosa) lo que filtra: sin RLS la misma consulta ve a la otra empresa.
 */
const A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const MIGRACIONES = join(__dirname, 'migrations');

type Db = PgliteDatabase<typeof schema>;

/** Drizzle envuelve el error de Postgres: el motivo real viene en `cause`. */
const VIOLA_RLS = { cause: { message: expect.stringMatching(/violates row-level security policy/) } };

async function baseMigrada(): Promise<{ pg: PGlite; db: Db }> {
  const pg = new PGlite();
  // Roles de la Data API de Supabase, para ejercitar los REVOKE de la migración.
  await pg.exec('create role anon nologin; create role authenticated nologin;');
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: MIGRACIONES });
  // Siembra como dueño (superusuario, salta RLS): una fila por empresa.
  await db.insert(schema.tenancyProbe).values([
    { id: '000000000000000000000a01', businessId: A, nombre: 'de A' },
    { id: '000000000000000000000b01', businessId: B, nombre: 'de B' },
  ]);
  return { pg, db };
}

describe('Postgres · aislamiento entre empresas (RLS)', () => {
  let pg: PGlite;
  let db: Db;

  beforeAll(async () => {
    ({ pg, db } = await baseMigrada());
  }, 60_000);

  afterAll(async () => {
    await pg?.close();
  });

  it('dentro de withTenant(A) solo se ven filas de A', async () => {
    const filas = await withTenant(db, A, (tx) => tx.select().from(schema.tenancyProbe));
    expect(filas.map((f) => f.businessId)).toEqual([A]);
  });

  it('la consulta corre como booki_app, no como el dueño', async () => {
    const r = await withTenant(db, A, (tx) => tx.execute(sql`select current_user as rol`));
    expect(r.rows[0]).toEqual({ rol: 'booki_app' });
  });

  it('tenantTx toma la empresa del TenantContext', async () => {
    const filas = await TenantContext.run({ businessId: B, dbName: dbNameForBusiness(B) }, () =>
      tenantTx(db, (tx) => tx.select().from(schema.tenancyProbe)),
    );
    expect(filas.map((f) => f.nombre)).toEqual(['de B']);
  });

  it('insertar con business_id de B estando en A falla por RLS', async () => {
    await expect(
      withTenant(db, A, (tx) =>
        tx.insert(schema.tenancyProbe).values({ id: '000000000000000000000a99', businessId: B, nombre: 'intruso' }),
      ),
    ).rejects.toMatchObject(VIOLA_RLS);
  });

  it('mover una fila propia a otra empresa también falla', async () => {
    await expect(
      withTenant(db, A, (tx) => tx.update(schema.tenancyProbe).set({ businessId: B })),
    ).rejects.toMatchObject(VIOLA_RLS);
  });

  it('borrar desde A no toca las filas de B', async () => {
    await withTenant(db, A, async (tx) => {
      await tx.delete(schema.tenancyProbe);
      throw new Error('rollback');
    }).catch(() => undefined);
    const filasB = await withTenant(db, B, (tx) => tx.select().from(schema.tenancyProbe));
    expect(filasB).toHaveLength(1);
  });

  it('insertar en la propia empresa sí funciona', async () => {
    await withTenant(db, A, (tx) =>
      tx.insert(schema.tenancyProbe).values({ id: '000000000000000000000a02', businessId: A, nombre: 'otra de A' }),
    );
    const filas = await withTenant(db, A, (tx) => tx.select().from(schema.tenancyProbe));
    expect(filas).toHaveLength(2);
  });

  it('sin empresa en contexto el helper lanza antes de consultar', async () => {
    expect(TenantContext.current()).toBeUndefined();
    let consulto = false;
    await expect(
      tenantTx(db, async () => {
        consulto = true;
      }),
    ).rejects.toThrow(/No hay empresa/);
    await expect(withTenant(db, '  ', async () => undefined)).rejects.toThrow(/No hay empresa/);
    expect(consulto).toBe(false);
  });

  it('como booki_app sin app.business_id no se ve nada (falla cerrado en la base)', async () => {
    const filas = await db.transaction(async (tx) => {
      await tx.execute(sql`set local role booki_app`);
      return tx.select().from(schema.tenancyProbe);
    });
    expect(filas).toEqual([]);
  });

  it('el valor de app.business_id no sobrevive a la transacción', async () => {
    await withTenant(db, A, async () => undefined);
    const r = await db.execute(sql`select app.current_business_id() as empresa, current_user as rol`);
    expect(r.rows[0]).toEqual({ empresa: null, rol: 'postgres' });
  });

  it('anon y authenticated no tienen acceso al schema app', async () => {
    const r = await db.execute(
      sql`select has_schema_privilege('anon', 'app', 'USAGE') as anon,
                 has_schema_privilege('authenticated', 'app', 'USAGE') as auth,
                 has_table_privilege('anon', 'app.tenancy_probe', 'SELECT') as anon_tabla`,
    );
    expect(r.rows[0]).toEqual({ anon: false, auth: false, anon_tabla: false });
  });

  it('PUBLIC no ejecuta funciones de app ni toca el schema; booki_app sí ejecuta', async () => {
    const r = await db.execute(
      sql`select
            bool_or(has_function_privilege('public', p.oid, 'EXECUTE')) as publico,
            bool_and(has_function_privilege('booki_app', p.oid, 'EXECUTE')) as app,
            has_schema_privilege('public', 'app', 'USAGE') as esquema
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'app'`,
    );
    expect(r.rows[0]).toEqual({ publico: false, app: true, esquema: false });
  });

  it('booki_app no salta RLS y la tabla tiene RLS forzada', async () => {
    const r = await db.execute(
      sql`select r.rolbypassrls as bypass, r.rolcanlogin as login, c.relrowsecurity as rls, c.relforcerowsecurity as forzada
          from pg_roles r, pg_class c
          where r.rolname = 'booki_app' and c.oid = 'app.tenancy_probe'::regclass`,
    );
    expect(r.rows[0]).toEqual({ bypass: false, login: false, rls: true, forzada: true });
  });
});

describe('Postgres · control: la prueba detecta una fuga', () => {
  it('sin RLS la misma consulta desde A ve las filas de B', async () => {
    const { pg, db } = await baseMigrada();
    try {
      await db.execute(sql`alter table app.tenancy_probe disable row level security`);
      const filas = await withTenant(db, A, (tx) => tx.select().from(schema.tenancyProbe));
      expect(filas.map((f) => f.businessId).sort()).toEqual([A, B]);
    } finally {
      await pg.close();
    }
  }, 60_000);
});
