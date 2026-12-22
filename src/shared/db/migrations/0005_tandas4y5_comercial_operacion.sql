CREATE TABLE "app"."catalog_product_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"catalog_product_id" text NOT NULL,
	"kind" text NOT NULL,
	"position" integer NOT NULL,
	"product_id" text NOT NULL,
	"qty" numeric NOT NULL,
	CONSTRAINT "catalog_product_lines_qty_check" CHECK ("app"."catalog_product_lines"."qty" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."catalog_product_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."catalog_products" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."catalog_products_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"category_id" text,
	"sale_price" numeric DEFAULT 0 NOT NULL,
	"iva_rate" integer DEFAULT 19 NOT NULL,
	"iva_type" text DEFAULT 'gravado' NOT NULL,
	"tratamiento_fiscal" text,
	"bolsa_plastica" boolean DEFAULT false NOT NULL,
	"source_type" text DEFAULT 'inventory' NOT NULL,
	"inventory_product_id" text,
	"qty_per_unit" numeric DEFAULT 1,
	"labor_cost" numeric DEFAULT 0 NOT NULL,
	"packaging_cost" numeric DEFAULT 0 NOT NULL,
	"image_url" text,
	"image_pathname" text,
	"active" boolean DEFAULT true NOT NULL,
	"auto_from_inventory" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_products_sku_no_vacio" CHECK ("app"."catalog_products"."sku" <> ''),
	CONSTRAINT "catalog_products_name_no_vacio" CHECK ("app"."catalog_products"."name" <> ''),
	CONSTRAINT "catalog_products_sale_price_check" CHECK ("app"."catalog_products"."sale_price" >= 0),
	CONSTRAINT "catalog_products_qty_per_unit_check" CHECK ("app"."catalog_products"."qty_per_unit" is null or "app"."catalog_products"."qty_per_unit" >= 0),
	CONSTRAINT "catalog_products_labor_cost_check" CHECK ("app"."catalog_products"."labor_cost" >= 0),
	CONSTRAINT "catalog_products_packaging_cost_check" CHECK ("app"."catalog_products"."packaging_cost" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."catalog_products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."price_list_items" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"price_list_id" text NOT NULL,
	"position" integer NOT NULL,
	"catalog_product_id" text NOT NULL,
	"price" numeric NOT NULL,
	"min_qty" numeric,
	CONSTRAINT "price_list_items_price_check" CHECK ("app"."price_list_items"."price" >= 0),
	CONSTRAINT "price_list_items_min_qty_check" CHECK ("app"."price_list_items"."min_qty" is null or "app"."price_list_items"."min_qty" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."price_list_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."price_lists" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."price_lists_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"description" text,
	"discount_percent" numeric DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_lists_name_no_vacio" CHECK ("app"."price_lists"."name" <> ''),
	CONSTRAINT "price_lists_discount_percent_check" CHECK ("app"."price_lists"."discount_percent" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "app"."price_lists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."customers" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."customers_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"doc_type" text DEFAULT 'CC' NOT NULL,
	"doc_number" text NOT NULL,
	"phone" text,
	"email" text,
	"address" text,
	"city" text,
	"dian_doc_type" text,
	"nit_dv" text,
	"tipo_persona" text,
	"responsabilidades_fiscales" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"regimen" text,
	"municipio_dane" text,
	"email_facturacion" text,
	"credit_limit" numeric DEFAULT 0 NOT NULL,
	"price_list_id" text,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_by_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_name_no_vacio" CHECK ("app"."customers"."name" <> ''),
	CONSTRAINT "customers_doc_number_no_vacio" CHECK ("app"."customers"."doc_number" <> ''),
	CONSTRAINT "customers_credit_limit_check" CHECK ("app"."customers"."credit_limit" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."customers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."delivery_zones" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."delivery_zones_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"sede_id" text NOT NULL,
	"name" text NOT NULL,
	"fee" numeric DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_zones_name_no_vacio" CHECK ("app"."delivery_zones"."name" <> ''),
	CONSTRAINT "delivery_zones_fee_check" CHECK ("app"."delivery_zones"."fee" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."delivery_zones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."discounts" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."discounts_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"sede_id" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"value" numeric NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discounts_name_no_vacio" CHECK ("app"."discounts"."name" <> ''),
	CONSTRAINT "discounts_value_check" CHECK ("app"."discounts"."value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."discounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."bom_recipes" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"product_id" text NOT NULL,
	"name" text NOT NULL,
	"output_qty" numeric DEFAULT 1 NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"extra_cost" numeric DEFAULT 0 NOT NULL,
	"packaging_cost" numeric DEFAULT 0 NOT NULL,
	"note" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bom_recipes_output_qty_check" CHECK ("app"."bom_recipes"."output_qty" >= 0),
	CONSTRAINT "bom_recipes_extra_cost_check" CHECK ("app"."bom_recipes"."extra_cost" >= 0),
	CONSTRAINT "bom_recipes_packaging_cost_check" CHECK ("app"."bom_recipes"."packaging_cost" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."bom_recipes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."production_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."production_orders_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"number" text NOT NULL,
	"sede_id" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"date" text NOT NULL,
	"bom_id" text,
	"product_id" text NOT NULL,
	"product_name" text NOT NULL,
	"unit" text NOT NULL,
	"planned_qty" numeric NOT NULL,
	"produced_qty" numeric DEFAULT 0 NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"extra_cost" numeric DEFAULT 0 NOT NULL,
	"packaging_cost" numeric DEFAULT 0 NOT NULL,
	"materials_cost" numeric DEFAULT 0 NOT NULL,
	"total_cost" numeric DEFAULT 0 NOT NULL,
	"unit_cost" numeric DEFAULT 0 NOT NULL,
	"lot_code" text,
	"expires_at" text,
	"note" text,
	"created_by_email" text NOT NULL,
	"completed_at" timestamp with time zone,
	"completed_by_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "production_orders_planned_check" CHECK ("app"."production_orders"."planned_qty" >= 0),
	CONSTRAINT "production_orders_produced_check" CHECK ("app"."production_orders"."produced_qty" >= 0),
	CONSTRAINT "production_orders_extra_cost_check" CHECK ("app"."production_orders"."extra_cost" >= 0),
	CONSTRAINT "production_orders_packaging_cost_check" CHECK ("app"."production_orders"."packaging_cost" >= 0),
	CONSTRAINT "production_orders_materials_cost_check" CHECK ("app"."production_orders"."materials_cost" >= 0),
	CONSTRAINT "production_orders_total_cost_check" CHECK ("app"."production_orders"."total_cost" >= 0),
	CONSTRAINT "production_orders_unit_cost_check" CHECK ("app"."production_orders"."unit_cost" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."production_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."purchase_order_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"order_id" text NOT NULL,
	"line_index" integer NOT NULL,
	"product_id" text,
	"description" text NOT NULL,
	"qty" numeric NOT NULL,
	"qty_received" numeric DEFAULT 0 NOT NULL,
	"unit_cost" numeric NOT NULL,
	"in_purchase_units" boolean DEFAULT false NOT NULL,
	"purchase_unit" text,
	"purchase_factor" numeric,
	"tax_code" text,
	"subtotal" numeric NOT NULL,
	"tax_amount" numeric DEFAULT 0 NOT NULL,
	CONSTRAINT "purchase_order_lines_qty_check" CHECK ("app"."purchase_order_lines"."qty" >= 0),
	CONSTRAINT "purchase_order_lines_unit_cost_check" CHECK ("app"."purchase_order_lines"."unit_cost" >= 0),
	CONSTRAINT "purchase_order_lines_factor_check" CHECK ("app"."purchase_order_lines"."purchase_factor" >= 0),
	CONSTRAINT "purchase_order_lines_subtotal_check" CHECK ("app"."purchase_order_lines"."subtotal" >= 0),
	CONSTRAINT "purchase_order_lines_tax_check" CHECK ("app"."purchase_order_lines"."tax_amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."purchase_order_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."purchase_order_receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."purchase_order_receipts_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"order_id" text NOT NULL,
	"date" text NOT NULL,
	"lines" jsonb NOT NULL,
	"note" text,
	"user_email" text NOT NULL,
	"payable_id" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."purchase_order_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."purchase_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."purchase_orders_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"number" text NOT NULL,
	"sede_id" text NOT NULL,
	"supplier_id" text,
	"supplier_name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"issue_date" text NOT NULL,
	"expected_date" text,
	"subtotal" numeric DEFAULT 0 NOT NULL,
	"tax_amount" numeric DEFAULT 0 NOT NULL,
	"total" numeric DEFAULT 0 NOT NULL,
	"note" text,
	"created_by_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_orders_subtotal_check" CHECK ("app"."purchase_orders"."subtotal" >= 0),
	CONSTRAINT "purchase_orders_tax_check" CHECK ("app"."purchase_orders"."tax_amount" >= 0),
	CONSTRAINT "purchase_orders_total_check" CHECK ("app"."purchase_orders"."total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."purchase_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."restaurant_order_items" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."restaurant_order_items_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"order_id" text NOT NULL,
	"product_id" text,
	"name" text NOT NULL,
	"qty" numeric NOT NULL,
	"unit_price" numeric NOT NULL,
	"note" text,
	"station" text,
	"sent_to_kitchen" boolean DEFAULT false NOT NULL,
	CONSTRAINT "restaurant_order_items_qty_check" CHECK ("app"."restaurant_order_items"."qty" >= 1),
	CONSTRAINT "restaurant_order_items_unit_price_check" CHECK ("app"."restaurant_order_items"."unit_price" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."restaurant_order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."restaurant_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."restaurant_orders_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"number" text NOT NULL,
	"sede_id" text NOT NULL,
	"table_id" text NOT NULL,
	"table_name" text NOT NULL,
	"zone" text,
	"guests" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"subtotal" numeric DEFAULT 0 NOT NULL,
	"inc_rate" numeric DEFAULT 8 NOT NULL,
	"inc_amount" numeric DEFAULT 0 NOT NULL,
	"tip_rate" numeric DEFAULT 10 NOT NULL,
	"tip_accepted" boolean DEFAULT true NOT NULL,
	"tip_amount" numeric DEFAULT 0 NOT NULL,
	"total" numeric DEFAULT 0 NOT NULL,
	"waiter_email" text NOT NULL,
	"pos_order_id" text,
	"sent_at" timestamp with time zone,
	"billed_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "restaurant_orders_guests_check" CHECK ("app"."restaurant_orders"."guests" >= 1),
	CONSTRAINT "restaurant_orders_subtotal_check" CHECK ("app"."restaurant_orders"."subtotal" >= 0),
	CONSTRAINT "restaurant_orders_inc_rate_check" CHECK ("app"."restaurant_orders"."inc_rate" >= 0),
	CONSTRAINT "restaurant_orders_inc_amount_check" CHECK ("app"."restaurant_orders"."inc_amount" >= 0),
	CONSTRAINT "restaurant_orders_tip_rate_check" CHECK ("app"."restaurant_orders"."tip_rate" >= 0),
	CONSTRAINT "restaurant_orders_tip_amount_check" CHECK ("app"."restaurant_orders"."tip_amount" >= 0),
	CONSTRAINT "restaurant_orders_total_check" CHECK ("app"."restaurant_orders"."total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."restaurant_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."restaurant_tables" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"name" text NOT NULL,
	"zone" text DEFAULT 'Principal' NOT NULL,
	"seats" integer DEFAULT 4 NOT NULL,
	"status" text DEFAULT 'free' NOT NULL,
	"current_order_id" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "restaurant_tables_seats_check" CHECK ("app"."restaurant_tables"."seats" >= 1)
);
--> statement-breakpoint
ALTER TABLE "app"."restaurant_tables" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."suppliers" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."suppliers_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"doc_type" text DEFAULT 'NIT' NOT NULL,
	"doc_number" text NOT NULL,
	"phone" text,
	"email" text,
	"contact_name" text,
	"address" text,
	"city" text,
	"category" text,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_name_no_vacio" CHECK ("app"."suppliers"."name" <> ''),
	CONSTRAINT "suppliers_doc_number_no_vacio" CHECK ("app"."suppliers"."doc_number" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."suppliers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "catalog_product_lines_business_parent_idx" ON "app"."catalog_product_lines" USING btree ("business_id","catalog_product_id","kind","position");--> statement-breakpoint
CREATE INDEX "catalog_product_lines_business_product_idx" ON "app"."catalog_product_lines" USING btree ("business_id","product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_products_business_sku_uq" ON "app"."catalog_products" USING btree ("business_id","sku");--> statement-breakpoint
CREATE INDEX "catalog_products_business_name_idx" ON "app"."catalog_products" USING btree ("business_id","name");--> statement-breakpoint
CREATE INDEX "catalog_products_business_inventory_idx" ON "app"."catalog_products" USING btree ("business_id","inventory_product_id") WHERE "app"."catalog_products"."inventory_product_id" is not null;--> statement-breakpoint
CREATE INDEX "price_list_items_business_list_idx" ON "app"."price_list_items" USING btree ("business_id","price_list_id","position");--> statement-breakpoint
CREATE INDEX "price_list_items_business_product_idx" ON "app"."price_list_items" USING btree ("business_id","catalog_product_id");--> statement-breakpoint
CREATE INDEX "price_lists_business_name_idx" ON "app"."price_lists" USING btree ("business_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_business_doc_uq" ON "app"."customers" USING btree ("business_id","doc_type","doc_number");--> statement-breakpoint
CREATE INDEX "customers_business_name_idx" ON "app"."customers" USING btree ("business_id","name");--> statement-breakpoint
CREATE INDEX "delivery_zones_business_sede_name_idx" ON "app"."delivery_zones" USING btree ("business_id","sede_id","name");--> statement-breakpoint
CREATE INDEX "discounts_business_sede_idx" ON "app"."discounts" USING btree ("business_id","sede_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bom_recipes_business_product_uq" ON "app"."bom_recipes" USING btree ("business_id","product_id");--> statement-breakpoint
CREATE INDEX "bom_recipes_business_name_idx" ON "app"."bom_recipes" USING btree ("business_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "production_orders_business_number_uq" ON "app"."production_orders" USING btree ("business_id","number");--> statement-breakpoint
CREATE INDEX "production_orders_business_sede_status_idx" ON "app"."production_orders" USING btree ("business_id","sede_id","status");--> statement-breakpoint
CREATE INDEX "production_orders_business_created_idx" ON "app"."production_orders" USING btree ("business_id","created_at");--> statement-breakpoint
CREATE INDEX "production_orders_business_product_status_idx" ON "app"."production_orders" USING btree ("business_id","product_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_lines_order_idx_uq" ON "app"."purchase_order_lines" USING btree ("business_id","order_id","line_index");--> statement-breakpoint
CREATE INDEX "purchase_order_lines_business_product_idx" ON "app"."purchase_order_lines" USING btree ("business_id","product_id");--> statement-breakpoint
CREATE INDEX "purchase_order_receipts_business_order_idx" ON "app"."purchase_order_receipts" USING btree ("business_id","order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_orders_business_number_uq" ON "app"."purchase_orders" USING btree ("business_id","number");--> statement-breakpoint
CREATE INDEX "purchase_orders_business_sede_status_idx" ON "app"."purchase_orders" USING btree ("business_id","sede_id","status");--> statement-breakpoint
CREATE INDEX "purchase_orders_business_created_idx" ON "app"."purchase_orders" USING btree ("business_id","created_at");--> statement-breakpoint
CREATE INDEX "restaurant_order_items_business_order_idx" ON "app"."restaurant_order_items" USING btree ("business_id","order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "restaurant_orders_business_number_uq" ON "app"."restaurant_orders" USING btree ("business_id","number");--> statement-breakpoint
CREATE INDEX "restaurant_orders_business_sede_status_idx" ON "app"."restaurant_orders" USING btree ("business_id","sede_id","status");--> statement-breakpoint
CREATE INDEX "restaurant_orders_business_created_idx" ON "app"."restaurant_orders" USING btree ("business_id","created_at");--> statement-breakpoint
CREATE INDEX "restaurant_tables_business_sede_zone_name_idx" ON "app"."restaurant_tables" USING btree ("business_id","sede_id","zone","name");--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_business_doc_uq" ON "app"."suppliers" USING btree ("business_id","doc_type","doc_number");--> statement-breakpoint
CREATE INDEX "suppliers_business_name_idx" ON "app"."suppliers" USING btree ("business_id","name");--> statement-breakpoint
CREATE POLICY "catalog_product_lines_aislamiento" ON "app"."catalog_product_lines" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "catalog_products_aislamiento" ON "app"."catalog_products" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "price_list_items_aislamiento" ON "app"."price_list_items" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "price_lists_aislamiento" ON "app"."price_lists" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "customers_aislamiento" ON "app"."customers" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "delivery_zones_aislamiento" ON "app"."delivery_zones" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "discounts_aislamiento" ON "app"."discounts" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "bom_recipes_aislamiento" ON "app"."bom_recipes" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "production_orders_aislamiento" ON "app"."production_orders" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "purchase_order_lines_aislamiento" ON "app"."purchase_order_lines" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "purchase_order_receipts_aislamiento" ON "app"."purchase_order_receipts" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "purchase_orders_aislamiento" ON "app"."purchase_orders" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "restaurant_order_items_aislamiento" ON "app"."restaurant_order_items" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "restaurant_orders_aislamiento" ON "app"."restaurant_orders" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "restaurant_tables_aislamiento" ON "app"."restaurant_tables" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "suppliers_aislamiento" ON "app"."suppliers" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
-- Agregado a mano (drizzle-kit no lo emite): RLS forzada en toda tabla de `app`. Idempotente.
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'app' LOOP
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END
$$;
