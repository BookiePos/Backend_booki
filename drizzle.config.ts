import { defineConfig } from 'drizzle-kit';

/**
 * drizzle-kit: `pnpm db:generate` compara `src/shared/db/schema.ts` con la
 * última instantánea y escribe la migración SQL; `pnpm db:migrate` la aplica.
 *
 * Para migrar se prefiere `DATABASE_URL_MIGRACIONES` (conexión directa o pooler
 * en modo sesión, puerto 5432): el modo transacción (6543) no garantiza que una
 * migración larga quede en una sola conexión. Si falta, se usa `DATABASE_URL`.
 * Generar no necesita base.
 */
try {
  // Node >= 20.12: lee `.env` si existe (drizzle-kit no lo hace solo).
  process.loadEnvFile?.();
} catch {
  // Sin `.env`: se usan las variables del entorno tal cual.
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/shared/db/schema.ts',
  out: './src/shared/db/migrations',
  schemaFilter: ['app'],
  dbCredentials: {
    url: process.env.DATABASE_URL_MIGRACIONES || process.env.DATABASE_URL || '',
  },
  strict: true,
  verbose: true,
});
