CREATE TABLE "app"."finance_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sede_id" text,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"opening_balance" numeric DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"auto_methods" text[] DEFAULT '{}'::text[] NOT NULL,
	"note" text,
	"last_reconciled_date" text,
	"last_reconciled_balance" numeric,
	"last_reconciled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."finance_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."finance_budgets" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"name" text NOT NULL,
	"fiscal_year" integer NOT NULL,
	"sede_id" text,
	"scenario" text DEFAULT 'base' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."finance_budgets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."finance_categories" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"account_code" text,
	"system" boolean DEFAULT false NOT NULL,
	"auto_source" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."finance_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."finance_expenses" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."finance_expenses_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"sede_id" text NOT NULL,
	"category_id" text NOT NULL,
	"category_name" text NOT NULL,
	"concept" text NOT NULL,
	"amount" numeric NOT NULL,
	"tax_amount" numeric DEFAULT 0 NOT NULL,
	"withholding_amount" numeric DEFAULT 0 NOT NULL,
	"date" text NOT NULL,
	"status" text DEFAULT 'paid' NOT NULL,
	"payment_method" text,
	"supplier_id" text,
	"supplier_name" text,
	"recurring" boolean DEFAULT false NOT NULL,
	"recurring_template_id" text,
	"recurring_period" text,
	"note" text,
	"created_by_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_expenses_amount_check" CHECK ("app"."finance_expenses"."amount" >= 0),
	CONSTRAINT "finance_expenses_tax_check" CHECK ("app"."finance_expenses"."tax_amount" >= 0),
	CONSTRAINT "finance_expenses_withholding_check" CHECK ("app"."finance_expenses"."withholding_amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."finance_expenses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."finance_movements" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."finance_movements_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" text NOT NULL,
	"sede_id" text,
	"date" text NOT NULL,
	"direction" text NOT NULL,
	"amount" numeric NOT NULL,
	"category_id" text,
	"concept" text NOT NULL,
	"reconciled" boolean DEFAULT false NOT NULL,
	"source_type" text DEFAULT 'manual' NOT NULL,
	"source_id" text,
	"auto" boolean DEFAULT false NOT NULL,
	"created_by_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_movements_amount_check" CHECK ("app"."finance_movements"."amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."finance_movements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."finance_payable_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."finance_payable_payments_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"payable_id" text NOT NULL,
	"date" text NOT NULL,
	"amount" numeric NOT NULL,
	"method" text,
	"note" text,
	"user_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_payable_payments_amount_check" CHECK ("app"."finance_payable_payments"."amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."finance_payable_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."finance_payables" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"supplier_id" text,
	"supplier_name" text NOT NULL,
	"category_id" text,
	"doc_number" text,
	"issue_date" text NOT NULL,
	"due_date" text NOT NULL,
	"amount" numeric NOT NULL,
	"paid_amount" numeric DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"note" text,
	"created_by_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_payables_amount_check" CHECK ("app"."finance_payables"."amount" >= 0),
	CONSTRAINT "finance_payables_paid_check" CHECK ("app"."finance_payables"."paid_amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."finance_payables" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."finance_receivable_adjustments" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."finance_receivable_adjustments_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"receivable_id" text NOT NULL,
	"date" text NOT NULL,
	"amount" numeric NOT NULL,
	"return_id" text NOT NULL,
	"motivo" text NOT NULL,
	"user_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."finance_receivable_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."finance_receivable_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."finance_receivable_payments_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"receivable_id" text NOT NULL,
	"date" text NOT NULL,
	"amount" numeric NOT NULL,
	"method" text,
	"note" text,
	"user_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_receivable_payments_amount_check" CHECK ("app"."finance_receivable_payments"."amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."finance_receivable_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."finance_receivables" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"customer_id" text,
	"customer_name" text NOT NULL,
	"customer_doc" text,
	"customer_phone" text,
	"sale_id" text,
	"doc_number" text,
	"issue_date" text NOT NULL,
	"due_date" text NOT NULL,
	"amount" numeric NOT NULL,
	"paid_amount" numeric DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"note" text,
	"created_by_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_receivables_amount_check" CHECK ("app"."finance_receivables"."amount" >= 0),
	CONSTRAINT "finance_receivables_paid_check" CHECK ("app"."finance_receivables"."paid_amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."finance_receivables" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."finance_recurring_expenses" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"category_id" text NOT NULL,
	"category_name" text NOT NULL,
	"concept" text NOT NULL,
	"amount" numeric NOT NULL,
	"tax_amount" numeric DEFAULT 0 NOT NULL,
	"frequency" text DEFAULT 'monthly' NOT NULL,
	"day_of_month" integer DEFAULT 1 NOT NULL,
	"start_date" text NOT NULL,
	"end_date" text,
	"default_status" text DEFAULT 'payable' NOT NULL,
	"payment_method" text,
	"supplier_id" text,
	"supplier_name" text,
	"note" text,
	"active" boolean DEFAULT true NOT NULL,
	"auto_generate" boolean DEFAULT true NOT NULL,
	"last_generated_date" text,
	"created_by_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_recurring_expenses_amount_check" CHECK ("app"."finance_recurring_expenses"."amount" >= 0),
	CONSTRAINT "finance_recurring_expenses_tax_check" CHECK ("app"."finance_recurring_expenses"."tax_amount" >= 0),
	CONSTRAINT "finance_recurring_expenses_day_check" CHECK ("app"."finance_recurring_expenses"."day_of_month" between 1 and 28)
);
--> statement-breakpoint
ALTER TABLE "app"."finance_recurring_expenses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payment_settlements" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"date" text NOT NULL,
	"channel" text NOT NULL,
	"franchise" text DEFAULT '' NOT NULL,
	"key" text NOT NULL,
	"expected" numeric NOT NULL,
	"tickets" numeric DEFAULT 0 NOT NULL,
	"statement_amount" numeric NOT NULL,
	"commission" numeric DEFAULT 0 NOT NULL,
	"commission_iva" numeric DEFAULT 0 NOT NULL,
	"retefuente" numeric DEFAULT 0 NOT NULL,
	"rete_ica" numeric DEFAULT 0 NOT NULL,
	"rete_iva" numeric DEFAULT 0 NOT NULL,
	"difference" numeric NOT NULL,
	"status" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"note" text,
	"created_by_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_settlements_expected_check" CHECK ("app"."payment_settlements"."expected" >= 0),
	CONSTRAINT "payment_settlements_tickets_check" CHECK ("app"."payment_settlements"."tickets" >= 0),
	CONSTRAINT "payment_settlements_statement_check" CHECK ("app"."payment_settlements"."statement_amount" >= 0),
	CONSTRAINT "payment_settlements_commission_check" CHECK ("app"."payment_settlements"."commission" >= 0),
	CONSTRAINT "payment_settlements_commission_iva_check" CHECK ("app"."payment_settlements"."commission_iva" >= 0),
	CONSTRAINT "payment_settlements_retefuente_check" CHECK ("app"."payment_settlements"."retefuente" >= 0),
	CONSTRAINT "payment_settlements_rete_ica_check" CHECK ("app"."payment_settlements"."rete_ica" >= 0),
	CONSTRAINT "payment_settlements_rete_iva_check" CHECK ("app"."payment_settlements"."rete_iva" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."payment_settlements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."notas_sin_referencia" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"customer_name" text,
	"doc_number" text NOT NULL,
	"concepto" text NOT NULL,
	"desde" text NOT NULL,
	"hasta" text NOT NULL,
	"amount" numeric NOT NULL,
	"iva" numeric DEFAULT 0 NOT NULL,
	"inc" numeric DEFAULT 0 NOT NULL,
	"refund_method" text NOT NULL,
	"reason" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"estado" text DEFAULT 'en_curso' NOT NULL,
	"procesando_hasta" timestamp with time zone,
	"caja_hecha" boolean DEFAULT false NOT NULL,
	"asiento_hecho" boolean DEFAULT false NOT NULL,
	"abono_cartera" numeric DEFAULT 0 NOT NULL,
	"cartera_hecha" boolean DEFAULT false NOT NULL,
	"nota_fiscal" jsonb,
	"user_id" text NOT NULL,
	"user_email" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."notas_sin_referencia_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notas_sin_referencia_importes_no_negativos" CHECK (("app"."notas_sin_referencia"."amount" is null or "app"."notas_sin_referencia"."amount" >= 0) and ("app"."notas_sin_referencia"."iva" is null or "app"."notas_sin_referencia"."iva" >= 0) and ("app"."notas_sin_referencia"."inc" is null or "app"."notas_sin_referencia"."inc" >= 0) and ("app"."notas_sin_referencia"."abono_cartera" is null or "app"."notas_sin_referencia"."abono_cartera" >= 0))
);
--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."notas_sin_referencia_asignaciones" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"nota_id" text NOT NULL,
	"position" integer NOT NULL,
	"sale_id" text NOT NULL,
	"product_id" text NOT NULL,
	"amount" numeric NOT NULL,
	"tax" numeric NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia_asignaciones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."offline_conflicts" (
	"id" text NOT NULL,
	"business_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"sale_number" text NOT NULL,
	"reason" text NOT NULL,
	"message" text NOT NULL,
	"user_id" text NOT NULL,
	"user_email" text,
	"sold_at" timestamp with time zone,
	"expected_grand_total" numeric,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'abierto' NOT NULL,
	"sale_id" text,
	"resolved_by_id" text,
	"resolved_at" timestamp with time zone,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."offline_conflicts_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offline_conflicts_pk" PRIMARY KEY("business_id","id"),
	CONSTRAINT "offline_conflicts_importes_no_negativos" CHECK (("app"."offline_conflicts"."expected_grand_total" is null or "app"."offline_conflicts"."expected_grand_total" >= 0))
);
--> statement-breakpoint
ALTER TABLE "app"."offline_conflicts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."offline_reservations" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"caja_session_id" text NOT NULL,
	"user_id" text NOT NULL,
	"user_email" text NOT NULL,
	"device_id" text NOT NULL,
	"prefix" text NOT NULL,
	"from" integer NOT NULL,
	"to" integer NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."offline_reservations_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offline_reservations_rango" CHECK ("app"."offline_reservations"."from" >= 1 and "app"."offline_reservations"."to" >= 1)
);
--> statement-breakpoint
ALTER TABLE "app"."offline_reservations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."offline_sale_claims" (
	"id" text NOT NULL,
	"business_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"sale_number" text NOT NULL,
	"reservation_id" text NOT NULL,
	"user_id" text NOT NULL,
	"status" text DEFAULT 'processing' NOT NULL,
	"sale_id" text,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."offline_sale_claims_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offline_sale_claims_pk" PRIMARY KEY("business_id","id")
);
--> statement-breakpoint
ALTER TABLE "app"."offline_sale_claims" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."platform_settlements" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"platform" text NOT NULL,
	"sede_id" text NOT NULL,
	"sale_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"gross" numeric NOT NULL,
	"received" numeric NOT NULL,
	"commission" numeric NOT NULL,
	"commission_iva" numeric DEFAULT 0 NOT NULL,
	"retefuente" numeric DEFAULT 0 NOT NULL,
	"rete_ica" numeric DEFAULT 0 NOT NULL,
	"rete_iva" numeric DEFAULT 0 NOT NULL,
	"ajuste_precio" numeric DEFAULT 0 NOT NULL,
	"iva_descontable" boolean DEFAULT false NOT NULL,
	"date" text NOT NULL,
	"note" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by_email" text,
	"voided_by_email" text,
	"voided_at" timestamp with time zone,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."platform_settlements_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_settlements_importes_no_negativos" CHECK (("app"."platform_settlements"."gross" is null or "app"."platform_settlements"."gross" >= 0) and ("app"."platform_settlements"."received" is null or "app"."platform_settlements"."received" >= 0) and ("app"."platform_settlements"."commission" is null or "app"."platform_settlements"."commission" >= 0) and ("app"."platform_settlements"."commission_iva" is null or "app"."platform_settlements"."commission_iva" >= 0) and ("app"."platform_settlements"."retefuente" is null or "app"."platform_settlements"."retefuente" >= 0) and ("app"."platform_settlements"."rete_ica" is null or "app"."platform_settlements"."rete_ica" >= 0) and ("app"."platform_settlements"."rete_iva" is null or "app"."platform_settlements"."rete_iva" >= 0))
);
--> statement-breakpoint
ALTER TABLE "app"."platform_settlements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."saldo_favor_clientes" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"saldo" numeric DEFAULT 0 NOT NULL,
	"customer_name" text,
	"aplicados" text[],
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."saldo_favor_clientes_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_clientes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."saldo_favor_movimientos" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"customer_id" text,
	"tipo" text NOT NULL,
	"amount" numeric NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"sede_id" text,
	"fecha" text NOT NULL,
	"memo" text,
	"aplicado" boolean DEFAULT false NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."saldo_favor_movimientos_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saldo_favor_movimientos_importes_no_negativos" CHECK (("app"."saldo_favor_movimientos"."amount" is null or "app"."saldo_favor_movimientos"."amount" >= 0))
);
--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_movimientos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."sale_component_lots" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sale_id" text NOT NULL,
	"component_id" text NOT NULL,
	"position" integer NOT NULL,
	"lot_id" text,
	"qty" numeric NOT NULL,
	"unit_cost" numeric DEFAULT 0 NOT NULL,
	CONSTRAINT "sale_component_lots_importes_no_negativos" CHECK (("app"."sale_component_lots"."qty" is null or "app"."sale_component_lots"."qty" >= 0) and ("app"."sale_component_lots"."unit_cost" is null or "app"."sale_component_lots"."unit_cost" >= 0))
);
--> statement-breakpoint
ALTER TABLE "app"."sale_component_lots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."sale_components" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sale_id" text NOT NULL,
	"position" integer NOT NULL,
	"product_id" text NOT NULL,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"qty" numeric NOT NULL,
	"cost" numeric DEFAULT 0 NOT NULL,
	CONSTRAINT "sale_components_importes_no_negativos" CHECK (("app"."sale_components"."qty" is null or "app"."sale_components"."qty" >= 0) and ("app"."sale_components"."cost" is null or "app"."sale_components"."cost" >= 0))
);
--> statement-breakpoint
ALTER TABLE "app"."sale_components" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."sale_faltantes" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sale_id" text NOT NULL,
	"position" integer NOT NULL,
	"product_id" text,
	"qty" numeric,
	"unit_cost" numeric,
	"cost" numeric,
	"status" text,
	"real_cost" numeric,
	"regularizado_at" timestamp with time zone,
	"regularizado_por" text
);
--> statement-breakpoint
ALTER TABLE "app"."sale_faltantes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."sale_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sale_id" text NOT NULL,
	"position" integer NOT NULL,
	"product_id" text NOT NULL,
	"sku" text NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"qty" numeric NOT NULL,
	"unit_price" numeric NOT NULL,
	"line_total" numeric NOT NULL,
	"discount_amount" numeric DEFAULT 0 NOT NULL,
	"discount_name" text,
	"iva_rate" numeric DEFAULT 0 NOT NULL,
	"tax_kind" text DEFAULT 'iva' NOT NULL,
	"tax_rate" numeric DEFAULT 0 NOT NULL,
	"tax_treatment" text,
	"tax_base" numeric DEFAULT 0 NOT NULL,
	"tax_amount" numeric DEFAULT 0 NOT NULL,
	"bag_tax_unit" numeric,
	"bag_tax" numeric,
	"consumed_lots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "sale_lines_importes_no_negativos" CHECK (("app"."sale_lines"."qty" is null or "app"."sale_lines"."qty" >= 0) and ("app"."sale_lines"."unit_price" is null or "app"."sale_lines"."unit_price" >= 0) and ("app"."sale_lines"."line_total" is null or "app"."sale_lines"."line_total" >= 0) and ("app"."sale_lines"."discount_amount" is null or "app"."sale_lines"."discount_amount" >= 0) and ("app"."sale_lines"."iva_rate" is null or "app"."sale_lines"."iva_rate" >= 0) and ("app"."sale_lines"."tax_rate" is null or "app"."sale_lines"."tax_rate" >= 0) and ("app"."sale_lines"."tax_base" is null or "app"."sale_lines"."tax_base" >= 0) and ("app"."sale_lines"."tax_amount" is null or "app"."sale_lines"."tax_amount" >= 0) and ("app"."sale_lines"."bag_tax_unit" is null or "app"."sale_lines"."bag_tax_unit" >= 0) and ("app"."sale_lines"."bag_tax" is null or "app"."sale_lines"."bag_tax" >= 0))
);
--> statement-breakpoint
ALTER TABLE "app"."sale_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."sale_returns" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sale_id" text NOT NULL,
	"sale_number" text NOT NULL,
	"sede_id" text NOT NULL,
	"lines" jsonb NOT NULL,
	"components" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"kind" text,
	"concepto" text,
	"reason" text,
	"restock" text,
	"waste_recorded" boolean DEFAULT false NOT NULL,
	"refund_method" text NOT NULL,
	"refund_total" numeric NOT NULL,
	"refund_tax" numeric DEFAULT 0 NOT NULL,
	"tip_refund" numeric DEFAULT 0 NOT NULL,
	"note" text,
	"idempotency_key" text,
	"customer_id" text,
	"estado" text,
	"procesando_hasta" timestamp with time zone,
	"cartera_hecha" boolean,
	"stock_hecho" boolean,
	"caja_hecha" boolean,
	"asiento_hecho" boolean,
	"abono_cartera" numeric DEFAULT 0 NOT NULL,
	"a_saldo_favor" numeric DEFAULT 0 NOT NULL,
	"nota_fiscal" jsonb,
	"user_id" text NOT NULL,
	"user_email" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."sale_returns_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_returns_importes_no_negativos" CHECK (("app"."sale_returns"."refund_total" is null or "app"."sale_returns"."refund_total" >= 0) and ("app"."sale_returns"."refund_tax" is null or "app"."sale_returns"."refund_tax" >= 0) and ("app"."sale_returns"."tip_refund" is null or "app"."sale_returns"."tip_refund" >= 0) and ("app"."sale_returns"."abono_cartera" is null or "app"."sale_returns"."abono_cartera" >= 0) and ("app"."sale_returns"."a_saldo_favor" is null or "app"."sale_returns"."a_saldo_favor" >= 0))
);
--> statement-breakpoint
ALTER TABLE "app"."sale_returns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."sales" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"sale_number" text NOT NULL,
	"sede_id" text NOT NULL,
	"cashier_id" text NOT NULL,
	"cashier_email" text NOT NULL,
	"cashier_name" text,
	"seller" jsonb,
	"status" text DEFAULT 'completed' NOT NULL,
	"packaging" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"packaging_explicit" boolean DEFAULT false NOT NULL,
	"subtotal" numeric NOT NULL,
	"discount" jsonb,
	"discount_total" numeric DEFAULT 0 NOT NULL,
	"taxable_base" numeric DEFAULT 0 NOT NULL,
	"tax_total" numeric DEFAULT 0 NOT NULL,
	"total" numeric NOT NULL,
	"bag_tax_total" numeric DEFAULT 0 NOT NULL,
	"tip" numeric DEFAULT 0 NOT NULL,
	"order_type" text DEFAULT 'mostrador' NOT NULL,
	"delivery_fee" numeric DEFAULT 0 NOT NULL,
	"delivery_tax_kind" text,
	"delivery_tax_rate" numeric,
	"delivery_tax_base" numeric,
	"delivery_tax" numeric,
	"delivery" jsonb,
	"payment" jsonb NOT NULL,
	"payments" jsonb,
	"customer" jsonb,
	"customer_id" text,
	"caja_session_id" text,
	"order_id" text,
	"offline_id" text,
	"sold_at" timestamp with time zone,
	"offline_turno_origen_id" text,
	"offline_override_by_user_id" text,
	"offline_override_by_email" text,
	"offline_override_at" timestamp with time zone,
	"offline_override_regularizando_at" timestamp with time zone,
	"platform_code" text,
	"platform_external_id" text,
	"platform_ordered_at" text,
	"platform_accounting_date" text,
	"platform_commission_estimate" numeric,
	"platform_settlement_id" text,
	"documento_fiscal_solicitado" text,
	"documento_fiscal_estado" text,
	"documento_fiscal_documento_id" text,
	"documento_fiscal_tipo" text,
	"documento_fiscal_full_number" text,
	"documento_fiscal_cude" text,
	"documento_fiscal_qr_url" text,
	"documento_fiscal_dian_status" text,
	"documento_fiscal_error" text,
	"nota_anulacion" jsonb,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."sales_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_importes_no_negativos" CHECK (("app"."sales"."subtotal" is null or "app"."sales"."subtotal" >= 0) and ("app"."sales"."discount_total" is null or "app"."sales"."discount_total" >= 0) and ("app"."sales"."taxable_base" is null or "app"."sales"."taxable_base" >= 0) and ("app"."sales"."tax_total" is null or "app"."sales"."tax_total" >= 0) and ("app"."sales"."total" is null or "app"."sales"."total" >= 0) and ("app"."sales"."bag_tax_total" is null or "app"."sales"."bag_tax_total" >= 0) and ("app"."sales"."tip" is null or "app"."sales"."tip" >= 0) and ("app"."sales"."delivery_fee" is null or "app"."sales"."delivery_fee" >= 0) and ("app"."sales"."delivery_tax_rate" is null or "app"."sales"."delivery_tax_rate" >= 0) and ("app"."sales"."delivery_tax_base" is null or "app"."sales"."delivery_tax_base" >= 0) and ("app"."sales"."delivery_tax" is null or "app"."sales"."delivery_tax" >= 0) and ("app"."sales"."platform_commission_estimate" is null or "app"."sales"."platform_commission_estimate" >= 0))
);
--> statement-breakpoint
ALTER TABLE "app"."sales" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."sales_counters" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"clave" text NOT NULL,
	"seq" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."sales_counters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."sales_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"order_number" text NOT NULL,
	"sede_id" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"label" text,
	"note" text,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"opened_by_id" text NOT NULL,
	"opened_by_email" text NOT NULL,
	"sale_id" text,
	"sale_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"payment_seq" integer DEFAULT 0 NOT NULL,
	"restaurant_order_id" text,
	"closed_at" timestamp with time zone,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."sales_orders_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_orders_importes_no_negativos" CHECK (("app"."sales_orders"."payment_seq" is null or "app"."sales_orders"."payment_seq" >= 0))
);
--> statement-breakpoint
ALTER TABLE "app"."sales_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "finance_accounts_business_sede_active_idx" ON "app"."finance_accounts" USING btree ("business_id","sede_id","active");--> statement-breakpoint
CREATE INDEX "finance_budgets_business_year_sede_idx" ON "app"."finance_budgets" USING btree ("business_id","fiscal_year","sede_id");--> statement-breakpoint
CREATE INDEX "finance_categories_business_kind_active_idx" ON "app"."finance_categories" USING btree ("business_id","kind","active");--> statement-breakpoint
CREATE INDEX "finance_categories_business_system_idx" ON "app"."finance_categories" USING btree ("business_id","system");--> statement-breakpoint
CREATE INDEX "finance_expenses_business_sede_date_idx" ON "app"."finance_expenses" USING btree ("business_id","sede_id","date");--> statement-breakpoint
CREATE INDEX "finance_expenses_business_category_date_idx" ON "app"."finance_expenses" USING btree ("business_id","category_id","date");--> statement-breakpoint
CREATE INDEX "finance_expenses_business_status_idx" ON "app"."finance_expenses" USING btree ("business_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_expenses_plantilla_ocurrencia_uq" ON "app"."finance_expenses" USING btree ("business_id","recurring_template_id","recurring_period") WHERE "app"."finance_expenses"."recurring_template_id" is not null;--> statement-breakpoint
CREATE INDEX "finance_movements_business_account_date_idx" ON "app"."finance_movements" USING btree ("business_id","account_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "finance_movements_origen_auto_uq" ON "app"."finance_movements" USING btree ("business_id","source_type","source_id") WHERE "app"."finance_movements"."auto" = true and "app"."finance_movements"."source_id" is not null;--> statement-breakpoint
CREATE INDEX "finance_payable_payments_business_payable_idx" ON "app"."finance_payable_payments" USING btree ("business_id","payable_id");--> statement-breakpoint
CREATE INDEX "finance_payables_business_sede_status_idx" ON "app"."finance_payables" USING btree ("business_id","sede_id","status");--> statement-breakpoint
CREATE INDEX "finance_payables_business_status_due_idx" ON "app"."finance_payables" USING btree ("business_id","status","due_date");--> statement-breakpoint
CREATE INDEX "finance_receivable_adjustments_business_receivable_idx" ON "app"."finance_receivable_adjustments" USING btree ("business_id","receivable_id");--> statement-breakpoint
CREATE INDEX "finance_receivable_adjustments_business_return_idx" ON "app"."finance_receivable_adjustments" USING btree ("business_id","return_id");--> statement-breakpoint
CREATE INDEX "finance_receivable_payments_business_receivable_idx" ON "app"."finance_receivable_payments" USING btree ("business_id","receivable_id");--> statement-breakpoint
CREATE INDEX "finance_receivables_business_sede_status_idx" ON "app"."finance_receivables" USING btree ("business_id","sede_id","status");--> statement-breakpoint
CREATE INDEX "finance_receivables_business_status_due_idx" ON "app"."finance_receivables" USING btree ("business_id","status","due_date");--> statement-breakpoint
CREATE INDEX "finance_receivables_business_customer_idx" ON "app"."finance_receivables" USING btree ("business_id","customer_id");--> statement-breakpoint
CREATE INDEX "finance_receivables_business_sale_idx" ON "app"."finance_receivables" USING btree ("business_id","sale_id");--> statement-breakpoint
CREATE INDEX "finance_recurring_expenses_business_sede_active_idx" ON "app"."finance_recurring_expenses" USING btree ("business_id","sede_id","active");--> statement-breakpoint
CREATE INDEX "finance_recurring_expenses_business_active_auto_idx" ON "app"."finance_recurring_expenses" USING btree ("business_id","active","auto_generate");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_settlements_sede_date_key_uq" ON "app"."payment_settlements" USING btree ("business_id","sede_id","date","key");--> statement-breakpoint
CREATE UNIQUE INDEX "nota_sin_referencia_idempotente" ON "app"."notas_sin_referencia" USING btree ("business_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "notas_sin_referencia_business_sede_creada_idx" ON "app"."notas_sin_referencia" USING btree ("business_id","sede_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "notas_sin_referencia_business_abiertas_idx" ON "app"."notas_sin_referencia" USING btree ("business_id","estado","created_at") WHERE "app"."notas_sin_referencia"."estado" = 'en_curso';--> statement-breakpoint
CREATE UNIQUE INDEX "notas_sin_referencia_asignaciones_nota_position_uq" ON "app"."notas_sin_referencia_asignaciones" USING btree ("business_id","nota_id","position");--> statement-breakpoint
CREATE INDEX "notas_sin_referencia_asignaciones_business_venta_idx" ON "app"."notas_sin_referencia_asignaciones" USING btree ("business_id","sale_id");--> statement-breakpoint
CREATE INDEX "offline_conflicts_business_sede_estado_idx" ON "app"."offline_conflicts" USING btree ("business_id","sede_id","status","updated_at" desc);--> statement-breakpoint
CREATE INDEX "offline_reservations_business_sede_creada_idx" ON "app"."offline_reservations" USING btree ("business_id","sede_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "offline_reservations_business_caja_idx" ON "app"."offline_reservations" USING btree ("business_id","caja_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "offline_sale_claims_sede_numero_uq" ON "app"."offline_sale_claims" USING btree ("business_id","sede_id","sale_number");--> statement-breakpoint
CREATE INDEX "offline_sale_claims_business_reserva_idx" ON "app"."offline_sale_claims" USING btree ("business_id","reservation_id","status");--> statement-breakpoint
CREATE INDEX "platform_settlements_business_sede_plataforma_fecha_idx" ON "app"."platform_settlements" USING btree ("business_id","sede_id","platform","date" desc);--> statement-breakpoint
CREATE UNIQUE INDEX "saldo_favor_cliente" ON "app"."saldo_favor_clientes" USING btree ("business_id","customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "saldo_favor_movimiento_origen" ON "app"."saldo_favor_movimientos" USING btree ("business_id","source_type","source_id","tipo");--> statement-breakpoint
CREATE INDEX "saldo_favor_movimientos_business_cliente_creado_idx" ON "app"."saldo_favor_movimientos" USING btree ("business_id","customer_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "saldo_favor_sin_aplicar" ON "app"."saldo_favor_movimientos" USING btree ("business_id","aplicado","created_at") WHERE "app"."saldo_favor_movimientos"."aplicado" = false;--> statement-breakpoint
CREATE INDEX "sale_component_lots_business_lot_idx" ON "app"."sale_component_lots" USING btree ("business_id","lot_id");--> statement-breakpoint
CREATE INDEX "sale_component_lots_business_sale_idx" ON "app"."sale_component_lots" USING btree ("business_id","sale_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_components_sale_position_uq" ON "app"."sale_components" USING btree ("business_id","sale_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_faltantes_sale_position_uq" ON "app"."sale_faltantes" USING btree ("business_id","sale_id","position");--> statement-breakpoint
CREATE INDEX "sale_faltantes_business_status_idx" ON "app"."sale_faltantes" USING btree ("business_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_lines_sale_position_uq" ON "app"."sale_lines" USING btree ("business_id","sale_id","position");--> statement-breakpoint
CREATE INDEX "sale_lines_business_product_idx" ON "app"."sale_lines" USING btree ("business_id","product_id");--> statement-breakpoint
CREATE INDEX "sale_returns_business_sale_idx" ON "app"."sale_returns" USING btree ("business_id","sale_id");--> statement-breakpoint
CREATE INDEX "sale_returns_business_sede_creada_idx" ON "app"."sale_returns" USING btree ("business_id","sede_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "sale_returns_business_abiertas_idx" ON "app"."sale_returns" USING btree ("business_id","estado","created_at") WHERE "app"."sale_returns"."estado" = 'en_curso';--> statement-breakpoint
CREATE UNIQUE INDEX "sale_returns_devolucion_idempotente" ON "app"."sale_returns" USING btree ("business_id","sale_id","idempotency_key") WHERE "app"."sale_returns"."idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_business_sede_numero_uq" ON "app"."sales" USING btree ("business_id","sede_id","sale_number");--> statement-breakpoint
CREATE INDEX "sales_business_sede_creada_idx" ON "app"."sales" USING btree ("business_id","sede_id","created_at" desc);--> statement-breakpoint
CREATE UNIQUE INDEX "sales_llave_de_cobro_uq" ON "app"."sales" USING btree ("business_id","offline_id") WHERE "app"."sales"."offline_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_pedido_plataforma_unico" ON "app"."sales" USING btree ("business_id","platform_code","platform_external_id") WHERE "app"."sales"."platform_external_id" is not null and "app"."sales"."status" = 'completed';--> statement-breakpoint
CREATE INDEX "sales_plataforma_liquidacion_idx" ON "app"."sales" USING btree ("business_id","sede_id","platform_code","platform_settlement_id","created_at" desc) WHERE "app"."sales"."platform_code" is not null;--> statement-breakpoint
CREATE INDEX "sales_business_caja_idx" ON "app"."sales" USING btree ("business_id","caja_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_counters_business_clave_uq" ON "app"."sales_counters" USING btree ("business_id","clave");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_orders_business_sede_numero_uq" ON "app"."sales_orders" USING btree ("business_id","sede_id","order_number");--> statement-breakpoint
CREATE INDEX "sales_orders_business_sede_estado_idx" ON "app"."sales_orders" USING btree ("business_id","sede_id","status","updated_at" desc);--> statement-breakpoint
CREATE POLICY "finance_accounts_aislamiento" ON "app"."finance_accounts" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "finance_budgets_aislamiento" ON "app"."finance_budgets" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "finance_categories_aislamiento" ON "app"."finance_categories" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "finance_expenses_aislamiento" ON "app"."finance_expenses" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "finance_movements_aislamiento" ON "app"."finance_movements" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "finance_payable_payments_aislamiento" ON "app"."finance_payable_payments" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "finance_payables_aislamiento" ON "app"."finance_payables" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "finance_receivable_adjustments_aislamiento" ON "app"."finance_receivable_adjustments" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "finance_receivable_payments_aislamiento" ON "app"."finance_receivable_payments" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "finance_receivables_aislamiento" ON "app"."finance_receivables" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "finance_recurring_expenses_aislamiento" ON "app"."finance_recurring_expenses" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payment_settlements_aislamiento" ON "app"."payment_settlements" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "notas_sin_referencia_aislamiento" ON "app"."notas_sin_referencia" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "notas_sin_referencia_asignaciones_aislamiento" ON "app"."notas_sin_referencia_asignaciones" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "offline_conflicts_aislamiento" ON "app"."offline_conflicts" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "offline_reservations_aislamiento" ON "app"."offline_reservations" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "offline_sale_claims_aislamiento" ON "app"."offline_sale_claims" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "platform_settlements_aislamiento" ON "app"."platform_settlements" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "saldo_favor_clientes_aislamiento" ON "app"."saldo_favor_clientes" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "saldo_favor_movimientos_aislamiento" ON "app"."saldo_favor_movimientos" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "sale_component_lots_aislamiento" ON "app"."sale_component_lots" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "sale_components_aislamiento" ON "app"."sale_components" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "sale_faltantes_aislamiento" ON "app"."sale_faltantes" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "sale_lines_aislamiento" ON "app"."sale_lines" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "sale_returns_aislamiento" ON "app"."sale_returns" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "sales_aislamiento" ON "app"."sales" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "sales_counters_aislamiento" ON "app"."sales_counters" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "sales_orders_aislamiento" ON "app"."sales_orders" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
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
