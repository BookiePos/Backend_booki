-- Fase 1 de la migración Mongo → Supabase: base de tenencia.
--
-- Generada con `pnpm db:generate` y completada a mano con lo que drizzle-kit no
-- modela (rol, función, permisos y FORCE). La instantánea (meta/) refleja solo
-- lo que viene de `src/shared/db/schema.ts`; lo de abajo no la altera.
--
-- Qué deja:
--   * schema `app` (no expuesto por la Data API de Supabase);
--   * rol `booki_app` NOLOGIN y sin BYPASSRLS: la app hace `set local role
--     booki_app` en cada transacción de empresa, así RLS aplica aunque la
--     conexión sea del dueño de las tablas (postgres);
--   * `app.current_business_id()`, que lee `app.business_id` (lo pone
--     `set_config(..., true)` en la transacción);
--   * la tabla piloto `app.tenancy_probe` con RLS habilitada y forzada.
-- Las tablas reales llegan en la fase 3, cada una con la misma política.

CREATE SCHEMA "app";
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'booki_app') THEN
    CREATE ROLE booki_app NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
-- Quien migra es también quien conecta la app (postgres en Supabase): debe poder
-- hacer `SET ROLE booki_app`. Un superusuario ya puede; en Postgres 16+ el
-- creador con CREATEROLE no recibe la opción SET por defecto.
DO $$
BEGIN
  IF NOT pg_has_role(current_user, 'booki_app', 'MEMBER') THEN
    EXECUTE format('GRANT booki_app TO %I', current_user);
  END IF;
END
$$;
--> statement-breakpoint
-- Empresa activa de la transacción. NULL si no hay: la política compara con
-- NULL y no deja ver ni escribir nada (falla cerrado).
CREATE FUNCTION app.current_business_id() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.business_id', true), '') $$;
--> statement-breakpoint
CREATE TABLE "app"."tenancy_probe" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"nombre" text
);
--> statement-breakpoint
ALTER TABLE "app"."tenancy_probe" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."tenancy_probe" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "tenancy_probe_business_id_idx" ON "app"."tenancy_probe" USING btree ("business_id");--> statement-breakpoint
CREATE POLICY "tenancy_probe_aislamiento" ON "app"."tenancy_probe" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));
--> statement-breakpoint
-- Permisos del rol de la app: uso del schema y DML (nunca DDL) en sus tablas,
-- también en las que creen las migraciones siguientes.
GRANT USAGE ON SCHEMA app TO booki_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO booki_app;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app TO booki_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO booki_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT USAGE, SELECT ON SEQUENCES TO booki_app;
--> statement-breakpoint
-- Toda función nace con EXECUTE para PUBLIC y un default por schema no lo puede
-- quitar: cada función nueva de `app` repite este REVOKE + GRANT en su migración.
REVOKE ALL ON FUNCTION app.current_business_id() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.current_business_id() TO booki_app;
--> statement-breakpoint
-- Data API de Supabase: `anon` y `authenticated` no tocan nada de `app`. En un
-- Postgres sin Supabase (PGlite, local) esos roles no existen y se salta.
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA app FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA app FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA app FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE ALL ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END
$$;
