CREATE TABLE "app"."businesses" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"nit" text,
	"plan" text NOT NULL,
	"tipo_negocio" text NOT NULL,
	"status" text DEFAULT 'trial' NOT NULL,
	"trial_ends_at" timestamp with time zone,
	"db_name" text NOT NULL,
	"owner_email" text NOT NULL,
	"add_ons" jsonb DEFAULT '{}'::jsonb,
	"docs_this_month" numeric DEFAULT 0,
	"docs_period" text,
	"doc_credits" numeric DEFAULT 0,
	"doc_credit_payments" jsonb DEFAULT '[]'::jsonb,
	"scans_this_month" numeric DEFAULT 0,
	"scans_period" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."businesses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."business_directory" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"username" text,
	"empresa_id" text NOT NULL,
	"db_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."business_directory" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."login_fallos" (
	"id" text PRIMARY KEY NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	"hasta" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."login_fallos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."password_resets" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"empresa_id" text NOT NULL,
	"db_name" text NOT NULL,
	"user_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."password_resets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."registros_pendientes" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"tipo" text NOT NULL,
	"token_hash" text,
	"datos" jsonb,
	"password_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"ultimo_envio_at" timestamp with time zone,
	"envios" integer DEFAULT 0,
	"envio_dia_inicio" timestamp with time zone,
	"intentos_fallidos" integer DEFAULT 0,
	"consumiendo_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."registros_pendientes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."core_audit_logs" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"user_id" text,
	"user_email" text,
	"user_name" text,
	"role" text,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"module" text,
	"status_code" integer,
	"success" boolean DEFAULT true NOT NULL,
	"ip" text,
	"duration_ms" integer,
	"error" text,
	"action" text,
	"detail" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."core_audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."invitations" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"token_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"invited_by" text,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."refresh_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"jti" text NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked" boolean DEFAULT false NOT NULL,
	"rotated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."refresh_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."roles" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"permissions_customized" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."roles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."users" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"email" text NOT NULL,
	"username" text,
	"password_hash" text NOT NULL,
	"name" text NOT NULL,
	"role" text DEFAULT 'cashier' NOT NULL,
	"extra_permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sede_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."core_parameters" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"group_name" text NOT NULL,
	"value_type" text NOT NULL,
	"value" text NOT NULL,
	"sede_id" text,
	"unit" text,
	"effective_from" text NOT NULL,
	"note" text,
	"system" boolean DEFAULT false NOT NULL,
	"created_by_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."core_parameters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."core_tax_rates" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"rate" numeric NOT NULL,
	"basis" text DEFAULT 'porcentaje',
	"effective_from" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"system" boolean DEFAULT false NOT NULL,
	"note" text,
	"created_by_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."core_tax_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."fiscal_emitters" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"razon_social" text,
	"nit" text NOT NULL,
	"nit_norm" text NOT NULL,
	"nit_dv" text,
	"tipo_persona" text,
	"responsabilidad_fiscal" text,
	"responsable_iva" boolean,
	"responsable_inc" boolean,
	"franquicia" boolean,
	"gran_contribuyente" boolean,
	"regimen_renta" text,
	"ciiu" text,
	"direccion" text,
	"departamento" text,
	"ciudad" text,
	"municipio_dane" text,
	"telefono" text,
	"email_facturacion" text,
	"domicilio_manual" boolean,
	"tipo_ambiente" text DEFAULT '2' NOT NULL,
	"habilitado" boolean DEFAULT false NOT NULL,
	"habilitado_nomina" boolean DEFAULT false NOT NULL,
	"factura_software_id" text,
	"factura_pin" jsonb,
	"factura_test_set_id" text,
	"factura_set_aprobado_at" timestamp with time zone,
	"pos_set_aprobado_at" timestamp with time zone,
	"nomina_software_id" text,
	"nomina_pin" jsonb,
	"nomina_test_set_id" text,
	"cert_path" text,
	"cert_vence_at" timestamp with time zone,
	"cert_titular" text,
	"cert_password_cifrada" jsonb,
	"cert_huella" text,
	"cert_aviso" text,
	"cert_aviso_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."fiscal_emitters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."sedes" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"business_name" text,
	"address" text,
	"nit" text,
	"phone" text,
	"legal_note" text,
	"nit_dv" text,
	"tipo_persona" text,
	"responsabilidad_fiscal" text,
	"responsable_iva" boolean,
	"responsable_inc" boolean,
	"franquicia" boolean,
	"regimen_renta" text,
	"gran_contribuyente" boolean,
	"ciiu" text,
	"departamento" text,
	"ciudad" text,
	"email_facturacion" text,
	"emisor_id" text,
	"resolucion_fe" jsonb,
	"resoluciones_fe" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"puntos_venta" jsonb,
	"cobro_digital" jsonb,
	"cobro_qr_imagen" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."sedes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "businesses_db_name_uq" ON "app"."businesses" USING btree ("db_name");--> statement-breakpoint
CREATE INDEX "businesses_nit_idx" ON "app"."businesses" USING btree ("nit");--> statement-breakpoint
CREATE INDEX "businesses_status_idx" ON "app"."businesses" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "business_directory_email_uq" ON "app"."business_directory" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "business_directory_username_uq" ON "app"."business_directory" USING btree ("username");--> statement-breakpoint
CREATE INDEX "business_directory_empresa_idx" ON "app"."business_directory" USING btree ("empresa_id");--> statement-breakpoint
CREATE INDEX "login_fallos_hasta_idx" ON "app"."login_fallos" USING btree ("hasta");--> statement-breakpoint
CREATE INDEX "password_resets_token_hash_idx" ON "app"."password_resets" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "password_resets_user_idx" ON "app"."password_resets" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "password_resets_expires_idx" ON "app"."password_resets" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "email_confirmacion_unico" ON "app"."registros_pendientes" USING btree ("email") WHERE "app"."registros_pendientes"."tipo" = 'confirmacion';--> statement-breakpoint
CREATE UNIQUE INDEX "email_aviso_unico" ON "app"."registros_pendientes" USING btree ("email") WHERE "app"."registros_pendientes"."tipo" = 'aviso';--> statement-breakpoint
CREATE INDEX "registros_pendientes_token_hash_idx" ON "app"."registros_pendientes" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "registros_pendientes_expires_idx" ON "app"."registros_pendientes" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "core_audit_logs_business_id_idx" ON "app"."core_audit_logs" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "core_audit_logs_business_at_idx" ON "app"."core_audit_logs" USING btree ("business_id","at" desc);--> statement-breakpoint
CREATE INDEX "core_audit_logs_business_module_at_idx" ON "app"."core_audit_logs" USING btree ("business_id","module","at" desc);--> statement-breakpoint
CREATE INDEX "core_audit_logs_business_user_email_idx" ON "app"."core_audit_logs" USING btree ("business_id","user_email");--> statement-breakpoint
CREATE INDEX "core_audit_logs_business_action_idx" ON "app"."core_audit_logs" USING btree ("business_id","action");--> statement-breakpoint
CREATE INDEX "invitations_business_id_idx" ON "app"."invitations" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "invitations_business_token_idx" ON "app"."invitations" USING btree ("business_id","token_hash");--> statement-breakpoint
CREATE INDEX "invitations_business_email_idx" ON "app"."invitations" USING btree ("business_id","email");--> statement-breakpoint
CREATE INDEX "refresh_tokens_business_id_idx" ON "app"."refresh_tokens" USING btree ("business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "refresh_tokens_business_jti_uq" ON "app"."refresh_tokens" USING btree ("business_id","jti");--> statement-breakpoint
CREATE INDEX "refresh_tokens_business_user_idx" ON "app"."refresh_tokens" USING btree ("business_id","user_id");--> statement-breakpoint
CREATE INDEX "refresh_tokens_expires_idx" ON "app"."refresh_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "roles_business_id_idx" ON "app"."roles" USING btree ("business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roles_business_key_uq" ON "app"."roles" USING btree ("business_id","key");--> statement-breakpoint
CREATE INDEX "users_business_id_idx" ON "app"."users" USING btree ("business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_business_email_uq" ON "app"."users" USING btree ("business_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "users_business_username_uq" ON "app"."users" USING btree ("business_id","username");--> statement-breakpoint
CREATE UNIQUE INDEX "core_parameters_business_key_sede_vigencia_uq" ON "app"."core_parameters" USING btree ("business_id","key",coalesce("sede_id", ''),"effective_from");--> statement-breakpoint
CREATE INDEX "core_parameters_business_id_idx" ON "app"."core_parameters" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "core_parameters_business_group_idx" ON "app"."core_parameters" USING btree ("business_id","group_name");--> statement-breakpoint
CREATE UNIQUE INDEX "core_tax_rates_business_code_vigencia_uq" ON "app"."core_tax_rates" USING btree ("business_id","code","effective_from");--> statement-breakpoint
CREATE INDEX "core_tax_rates_business_id_idx" ON "app"."core_tax_rates" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "core_tax_rates_business_kind_idx" ON "app"."core_tax_rates" USING btree ("business_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_emitters_nit_norm_unico" ON "app"."fiscal_emitters" USING btree ("business_id","nit_norm");--> statement-breakpoint
CREATE INDEX "fiscal_emitters_business_id_idx" ON "app"."fiscal_emitters" USING btree ("business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sedes_business_code_uq" ON "app"."sedes" USING btree ("business_id","code");--> statement-breakpoint
CREATE INDEX "sedes_business_id_idx" ON "app"."sedes" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "sedes_business_emisor_idx" ON "app"."sedes" USING btree ("business_id","emisor_id");--> statement-breakpoint
CREATE POLICY "businesses_control" ON "app"."businesses" AS PERMISSIVE FOR ALL TO "booki_app" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "business_directory_control" ON "app"."business_directory" AS PERMISSIVE FOR ALL TO "booki_app" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "login_fallos_control" ON "app"."login_fallos" AS PERMISSIVE FOR ALL TO "booki_app" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "password_resets_control" ON "app"."password_resets" AS PERMISSIVE FOR ALL TO "booki_app" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "registros_pendientes_control" ON "app"."registros_pendientes" AS PERMISSIVE FOR ALL TO "booki_app" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "core_audit_logs_lectura" ON "app"."core_audit_logs" AS PERMISSIVE FOR SELECT TO public USING (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "core_audit_logs_insercion" ON "app"."core_audit_logs" AS PERMISSIVE FOR INSERT TO public WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "invitations_aislamiento" ON "app"."invitations" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "refresh_tokens_aislamiento" ON "app"."refresh_tokens" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "roles_aislamiento" ON "app"."roles" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "users_aislamiento" ON "app"."users" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "core_parameters_aislamiento" ON "app"."core_parameters" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "core_tax_rates_aislamiento" ON "app"."core_tax_rates" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "fiscal_emitters_aislamiento" ON "app"."fiscal_emitters" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "sedes_aislamiento" ON "app"."sedes" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
-- Agregado a mano (drizzle-kit no lo emite): RLS forzada en toda tabla de `app`,
-- también para el dueño de las tablas. Idempotente; cada migración de la fase 3
-- termina con este mismo bloque.
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'app' LOOP
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END
$$;
