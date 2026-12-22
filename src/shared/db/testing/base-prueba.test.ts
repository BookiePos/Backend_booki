import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { PostgresService } from '../postgres.module';
import * as schema from '../schema';

/**
 * Arnés de pruebas de los repositorios Postgres (fase 3): un Postgres real en
 * proceso (PGlite), sin red ni Docker.
 *
 *   1. aplica las migraciones versionadas (`src/shared/db/migrations`);
 *   2. aplica la diferencia entre la última instantánea y `schema.ts` actual
 *      (las tablas que un módulo agregó y aún no tienen migración: así un
 *      agente prueba sin generar migraciones, que se generan al integrar);
 *   3. fuerza RLS en toda tabla de `app` (drizzle-kit no lo emite).
 *
 * PGlite corre como superusuario `postgres`: sembrar con `db` salta RLS; el
 * `servicio` (PostgresService) consulta como `booki_app` y RLS aplica, igual
 * que en producción.
 *
 * Uso típico (una base por archivo de spec; ~1 s en crear):
 *
 *   let base: BasePrueba;
 *   beforeAll(async () => { base = await basePrueba(); }, 60_000);
 *   afterAll(() => base.cerrar());
 */
export type DbPrueba = PgliteDatabase<typeof schema>;

export interface BasePrueba {
  pg: PGlite;
  /** Conexión del dueño (superusuario): siembra y revisa saltando RLS. */
  db: DbPrueba;
  /** El servicio que inyectan los repositorios, sobre esta base. */
  servicio: PostgresService;
  /** Vacía las tablas de `app` (entre pruebas). */
  vaciar(): Promise<void>;
  cerrar(): Promise<void>;
}

const MIGRACIONES = join(__dirname, '..', 'migrations');

function ultimaInstantanea(): Record<string, unknown> {
  const meta = join(MIGRACIONES, 'meta');
  const ultima = readdirSync(meta)
    .filter((f) => f.endsWith('_snapshot.json'))
    .sort()
    .pop();
  if (!ultima) throw new Error('No hay instantáneas en migrations/meta.');
  return JSON.parse(readFileSync(join(meta, ultima), 'utf8')) as Record<string, unknown>;
}

/** Sentencias para llevar la base desde la última migración hasta `schema.ts`. */
export async function sentenciasPendientes(): Promise<string[]> {
  // drizzle-kit/api es pesado: solo se carga en pruebas.
  const { generateDrizzleJson, generateMigration } = await import('drizzle-kit/api');
  const previa = ultimaInstantanea();
  const actual = generateDrizzleJson(schema as Record<string, unknown>, previa.id as string, ['app']);
  return generateMigration(previa as never, actual);
}

export async function basePrueba(): Promise<BasePrueba> {
  const pg = new PGlite();
  // Roles de la Data API de Supabase, para que las migraciones los ejerciten.
  await pg.exec('create role anon nologin; create role authenticated nologin;');
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: MIGRACIONES });
  for (const s of await sentenciasPendientes()) await pg.exec(s);
  await pg.exec(`
    do $$ declare t text; begin
      for t in select tablename from pg_tables where schemaname = 'app' loop
        execute format('alter table app.%I force row level security', t);
      end loop;
    end $$;`);

  const servicio = new PostgresService(db as never, null);
  return {
    pg,
    db,
    servicio,
    async vaciar() {
      const { rows } = await pg.query<{ t: string }>(`select tablename as t from pg_tables where schemaname = 'app'`);
      if (rows.length) await pg.exec(`truncate ${rows.map((r) => `app."${r.t}"`).join(', ')} cascade`);
    },
    cerrar: () => pg.close(),
  };
}
