CREATE TABLE "app"."caja_movements" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"session_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"type" text NOT NULL,
	"amount" numeric NOT NULL,
	"reason" text,
	"note" text,
	"user_id" text NOT NULL,
	"user_email" text NOT NULL,
	"user_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."caja_movements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."caja_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"opening_amount" numeric NOT NULL,
	"opening_bills" numeric,
	"opening_coins" numeric,
	"opened_by_id" text NOT NULL,
	"opened_by_email" text NOT NULL,
	"opened_by_name" text,
	"opened_at" timestamp with time zone NOT NULL,
	"note" text,
	"offline_notes" text[],
	"closed_at" timestamp with time zone,
	"closed_by_id" text,
	"closed_by_email" text,
	"closed_by_name" text,
	"counted_amount" numeric,
	"counted_bills" numeric,
	"counted_coins" numeric,
	"expected_cash" numeric,
	"difference" numeric,
	"tolerance_applied" numeric,
	"within_tolerance" boolean,
	"sales_count" numeric,
	"sales_total" numeric,
	"cash_sales_total" numeric,
	"movements_in" numeric,
	"movements_out" numeric,
	"close_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."caja_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."ledger_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"system" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."ledger_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."ledger_conciliacion_pendientes" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"operacion" text NOT NULL,
	"error" text NOT NULL,
	"intentos" integer NOT NULL,
	"ultimo_fallo" timestamp with time zone NOT NULL,
	"resuelto" boolean DEFAULT false NOT NULL,
	"resuelto_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."ledger_conciliacion_pendientes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."ledger_counters" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"clave" text NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."ledger_counters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."ledger_journal_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"number" text NOT NULL,
	"date" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text,
	"memo" text,
	"total_debit" numeric NOT NULL,
	"total_credit" numeric NOT NULL,
	"reversal_of" text,
	"reversed_by" text,
	"created_by_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_je_totales_ok" CHECK ("app"."ledger_journal_entries"."total_debit" >= 0 and "app"."ledger_journal_entries"."total_credit" >= 0 and "app"."ledger_journal_entries"."total_debit" = "app"."ledger_journal_entries"."total_credit")
);
--> statement-breakpoint
ALTER TABLE "app"."ledger_journal_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."ledger_journal_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"entry_id" text NOT NULL,
	"position" integer NOT NULL,
	"account_code" text NOT NULL,
	"account_name" text NOT NULL,
	"debit" numeric DEFAULT 0 NOT NULL,
	"credit" numeric DEFAULT 0 NOT NULL,
	"sede_id" text,
	"memo" text,
	CONSTRAINT "ledger_jl_montos_no_neg" CHECK ("app"."ledger_journal_lines"."debit" >= 0 and "app"."ledger_journal_lines"."credit" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."ledger_journal_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."product_categories" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."product_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."products" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sku" text NOT NULL,
	"item_type" text DEFAULT 'product' NOT NULL,
	"is_packaging" boolean DEFAULT false NOT NULL,
	"name" text NOT NULL,
	"brand" text,
	"supplier" text,
	"supplier_id" text,
	"description" text,
	"category_id" text,
	"unit" text DEFAULT 'und' NOT NULL,
	"weight" numeric,
	"purchase_unit" text,
	"purchase_factor" numeric,
	"barcode" text,
	"perishable" boolean DEFAULT false NOT NULL,
	"track_lots" boolean DEFAULT false NOT NULL,
	"shelf_life_days" numeric,
	"expires_at" timestamp with time zone,
	"min_stock" numeric DEFAULT 0 NOT NULL,
	"cost" numeric DEFAULT 0 NOT NULL,
	"sale_price" numeric,
	"image_url" text,
	"image_pathname" text,
	"active" boolean DEFAULT true NOT NULL,
	"merged_into" text,
	"merged_at" timestamp with time zone,
	"variant_of" text,
	"variant_attrs" jsonb,
	"variant_axes" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."stock_items" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"product_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"qty" numeric DEFAULT 0 NOT NULL,
	"min_stock" numeric,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."stock_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."stock_lots" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."stock_lots_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"product_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"lot_code" text NOT NULL,
	"supplier" text,
	"supplier_id" text,
	"expires_at" timestamp with time zone,
	"qty" numeric NOT NULL,
	"initial_qty" numeric NOT NULL,
	"unit_cost" numeric DEFAULT 0 NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."stock_lots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."stock_movements" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."stock_movements_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"type" text NOT NULL,
	"product_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"lot_id" text,
	"delta" numeric NOT NULL,
	"balance_after" numeric NOT NULL,
	"unit_cost" numeric,
	"reason" text,
	"note" text,
	"transfer_group_id" text,
	"user_id" text NOT NULL,
	"user_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."stock_movements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "caja_movements_business_session_created_idx" ON "app"."caja_movements" USING btree ("business_id","session_id","created_at" desc);--> statement-breakpoint
CREATE UNIQUE INDEX "caja_sessions_una_abierta_por_sede" ON "app"."caja_sessions" USING btree ("business_id","sede_id") WHERE "app"."caja_sessions"."status" = 'open';--> statement-breakpoint
CREATE INDEX "caja_sessions_business_sede_opened_idx" ON "app"."caja_sessions" USING btree ("business_id","sede_id","opened_at" desc);--> statement-breakpoint
CREATE INDEX "caja_sessions_business_status_closed_idx" ON "app"."caja_sessions" USING btree ("business_id","status","closed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_accounts_business_code_uq" ON "app"."ledger_accounts" USING btree ("business_id","code");--> statement-breakpoint
CREATE INDEX "ledger_accounts_business_type_code_idx" ON "app"."ledger_accounts" USING btree ("business_id","type","code");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_pendientes_abierto_unico" ON "app"."ledger_conciliacion_pendientes" USING btree ("business_id","source_type","source_id","operacion") WHERE "app"."ledger_conciliacion_pendientes"."resuelto" = false;--> statement-breakpoint
CREATE INDEX "ledger_pendientes_business_resuelto_fallo_idx" ON "app"."ledger_conciliacion_pendientes" USING btree ("business_id","resuelto","ultimo_fallo" desc);--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_counters_business_clave_uq" ON "app"."ledger_counters" USING btree ("business_id","clave");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_journal_entries_business_number_uq" ON "app"."ledger_journal_entries" USING btree ("business_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_journal_entries_origen_vivo_unico" ON "app"."ledger_journal_entries" USING btree ("business_id","source_type","source_id") WHERE "app"."ledger_journal_entries"."source_id" is not null and "app"."ledger_journal_entries"."reversal_of" is null and "app"."ledger_journal_entries"."reversed_by" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_journal_entries_una_reversa_por_asiento" ON "app"."ledger_journal_entries" USING btree ("business_id","reversal_of") WHERE "app"."ledger_journal_entries"."reversal_of" is not null;--> statement-breakpoint
CREATE INDEX "ledger_journal_entries_business_date_idx" ON "app"."ledger_journal_entries" USING btree ("business_id","date" desc);--> statement-breakpoint
CREATE INDEX "ledger_journal_entries_business_origen_idx" ON "app"."ledger_journal_entries" USING btree ("business_id","source_type","source_id","reversal_of");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_journal_lines_entry_position_uq" ON "app"."ledger_journal_lines" USING btree ("business_id","entry_id","position");--> statement-breakpoint
CREATE INDEX "ledger_journal_lines_business_account_idx" ON "app"."ledger_journal_lines" USING btree ("business_id","account_code");--> statement-breakpoint
CREATE UNIQUE INDEX "product_categories_business_name_uq" ON "app"."product_categories" USING btree ("business_id","name");--> statement-breakpoint
CREATE INDEX "product_categories_business_id_idx" ON "app"."product_categories" USING btree ("business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "products_business_sku_uq" ON "app"."products" USING btree ("business_id","sku");--> statement-breakpoint
CREATE INDEX "products_business_id_idx" ON "app"."products" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "products_business_name_idx" ON "app"."products" USING btree ("business_id","name");--> statement-breakpoint
CREATE INDEX "products_business_barcode_idx" ON "app"."products" USING btree ("business_id","barcode") WHERE "app"."products"."barcode" is not null;--> statement-breakpoint
CREATE INDEX "products_business_variant_of_idx" ON "app"."products" USING btree ("business_id","variant_of") WHERE "app"."products"."variant_of" is not null;--> statement-breakpoint
CREATE INDEX "products_business_category_idx" ON "app"."products" USING btree ("business_id","category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_items_business_product_sede_uq" ON "app"."stock_items" USING btree ("business_id","product_id","sede_id");--> statement-breakpoint
CREATE INDEX "stock_items_business_id_idx" ON "app"."stock_items" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "stock_items_business_sede_idx" ON "app"."stock_items" USING btree ("business_id","sede_id");--> statement-breakpoint
CREATE INDEX "stock_lots_business_id_idx" ON "app"."stock_lots" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "stock_lots_business_product_sede_exp_idx" ON "app"."stock_lots" USING btree ("business_id","product_id","sede_id","expires_at");--> statement-breakpoint
CREATE INDEX "stock_lots_business_sede_exp_idx" ON "app"."stock_lots" USING btree ("business_id","sede_id","expires_at");--> statement-breakpoint
CREATE INDEX "stock_movements_business_id_idx" ON "app"."stock_movements" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "stock_movements_business_sede_created_idx" ON "app"."stock_movements" USING btree ("business_id","sede_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_movements_business_product_sede_created_idx" ON "app"."stock_movements" USING btree ("business_id","product_id","sede_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_movements_business_lot_idx" ON "app"."stock_movements" USING btree ("business_id","lot_id");--> statement-breakpoint
CREATE POLICY "caja_movements_aislamiento" ON "app"."caja_movements" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "caja_sessions_aislamiento" ON "app"."caja_sessions" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "ledger_accounts_aislamiento" ON "app"."ledger_accounts" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "ledger_conciliacion_pendientes_aislamiento" ON "app"."ledger_conciliacion_pendientes" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "ledger_counters_aislamiento" ON "app"."ledger_counters" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "ledger_journal_entries_lectura" ON "app"."ledger_journal_entries" AS PERMISSIVE FOR SELECT TO public USING (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "ledger_journal_entries_insercion" ON "app"."ledger_journal_entries" AS PERMISSIVE FOR INSERT TO public WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "ledger_journal_entries_marcar_reversado" ON "app"."ledger_journal_entries" AS PERMISSIVE FOR UPDATE TO public USING (business_id = (select app.current_business_id()) and reversed_by is null) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "ledger_journal_lines_lectura" ON "app"."ledger_journal_lines" AS PERMISSIVE FOR SELECT TO public USING (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "ledger_journal_lines_insercion" ON "app"."ledger_journal_lines" AS PERMISSIVE FOR INSERT TO public WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "product_categories_aislamiento" ON "app"."product_categories" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "products_aislamiento" ON "app"."products" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "stock_items_aislamiento" ON "app"."stock_items" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "stock_lots_aislamiento" ON "app"."stock_lots" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "stock_movements_aislamiento" ON "app"."stock_movements" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
-- ── Agregado a mano ───────────────────────────────────────────────────────────
-- Libro inmutable también contra quien salta RLS (dueño de la tabla, service_role):
-- RLS limita filas, no columnas. Un asiento solo admite UNA escritura: poner
-- `reversed_by` (antes nulo) apuntando a su contra-asiento. Los renglones no
-- admiten ninguna. Propuesto por auditor-dinero (tanda 2 de la fase 3).
CREATE FUNCTION app.ledger_asiento_inmutable() RETURNS trigger
  LANGUAGE plpgsql SET search_path = ''
  AS $$
BEGIN
  IF tg_op = 'DELETE' THEN
    RAISE EXCEPTION 'asiento inmutable: no se borra' USING errcode = '42501';
  END IF;
  IF old.reversed_by IS NOT NULL OR new.reversed_by IS NULL THEN
    RAISE EXCEPTION 'asiento % inmutable', old.number USING errcode = '42501';
  END IF;
  IF (to_jsonb(new) - 'reversed_by' - 'updated_at') IS DISTINCT FROM (to_jsonb(old) - 'reversed_by' - 'updated_at') THEN
    RAISE EXCEPTION 'en un asiento solo se marca reversed_by' USING errcode = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM app.ledger_journal_entries r
     WHERE r.id = new.reversed_by AND r.business_id = old.business_id AND r.reversal_of = old.id
  ) THEN
    RAISE EXCEPTION 'reversed_by no apunta a un contra-asiento de este asiento' USING errcode = '42501';
  END IF;
  RETURN new;
END
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_journal_entries_inmutable BEFORE UPDATE OR DELETE ON app.ledger_journal_entries
  FOR EACH ROW EXECUTE FUNCTION app.ledger_asiento_inmutable();
--> statement-breakpoint
CREATE FUNCTION app.ledger_renglon_inmutable() RETURNS trigger
  LANGUAGE plpgsql SET search_path = ''
  AS $$
BEGIN
  RAISE EXCEPTION 'renglón de asiento inmutable' USING errcode = '42501';
END
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_journal_lines_inmutable BEFORE UPDATE OR DELETE ON app.ledger_journal_lines
  FOR EACH ROW EXECUTE FUNCTION app.ledger_renglon_inmutable();
--> statement-breakpoint
-- Toda función nueva de `app` nace con EXECUTE para PUBLIC (ver 0000).
REVOKE ALL ON FUNCTION app.ledger_asiento_inmutable() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ledger_renglon_inmutable() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ledger_asiento_inmutable() TO booki_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ledger_renglon_inmutable() TO booki_app;
--> statement-breakpoint
-- RLS forzada en toda tabla de `app` (drizzle-kit no lo emite). Idempotente.
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'app' LOOP
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END
$$;
