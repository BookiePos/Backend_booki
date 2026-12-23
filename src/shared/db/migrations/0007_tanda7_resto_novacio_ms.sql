CREATE TABLE "app"."billing_payment_methods" (
	"id" text PRIMARY KEY NOT NULL,
	"empresa_id" text NOT NULL,
	"payment_source_id" bigint NOT NULL,
	"customer_email" text NOT NULL,
	"brand" text,
	"last_four" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."billing_payment_methods" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."billing_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"empresa_id" text NOT NULL,
	"subscription_id" text,
	"reference" text NOT NULL,
	"kind" text NOT NULL,
	"amount_in_cents" numeric NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"wompi_transaction_id" text,
	"plan" text,
	"add_ons" jsonb,
	"doc_packages" integer,
	"billing_cycle" text,
	"applied" boolean DEFAULT false NOT NULL,
	"applying_at" timestamp (3) with time zone,
	"effects_done" text[] DEFAULT '{}'::text[] NOT NULL,
	"apply_version" integer,
	"last_reconcile_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."billing_payments_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	CONSTRAINT "billing_payments_reference_no_vacio" CHECK ("app"."billing_payments"."reference" <> ''),
	CONSTRAINT "billing_payments_kind_no_vacio" CHECK ("app"."billing_payments"."kind" <> ''),
	CONSTRAINT "billing_payments_empresa_no_vacio" CHECK ("app"."billing_payments"."empresa_id" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."billing_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"empresa_id" text NOT NULL,
	"plan" text NOT NULL,
	"billing_cycle" text DEFAULT 'monthly' NOT NULL,
	"add_ons" jsonb DEFAULT '{}'::jsonb,
	"payment_source_id" bigint NOT NULL,
	"customer_email" text NOT NULL,
	"amount_in_cents" numeric NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"current_period_end" timestamp (3) with time zone,
	"next_charge_at" timestamp (3) with time zone,
	"last_charge_attempt_at" timestamp (3) with time zone,
	"last_transaction_id" text,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"canceled_at" timestamp (3) with time zone,
	"access_ended_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."invoice_scans" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."invoice_scans_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"pages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"extractions" bigint DEFAULT 0,
	"draft" jsonb,
	"supplier_doc_number" text,
	"invoice_number" text,
	"supplier_id" text,
	"supplier_match" text DEFAULT 'unknown' NOT NULL,
	"sede_id" text,
	"uploader_sede_ids" text[],
	"line_decisions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"applied_to" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"created_by_email" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_scans_status_no_vacio" CHECK ("app"."invoice_scans"."status" <> ''),
	CONSTRAINT "invoice_scans_created_by_email_no_vacio" CHECK ("app"."invoice_scans"."created_by_email" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."invoice_scans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."supplier_item_aliases" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."supplier_item_aliases_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"supplier_id" text NOT NULL,
	"raw_text" text NOT NULL,
	"product_id" text NOT NULL,
	"texto_original" text,
	"contenido" numeric,
	"hits" bigint DEFAULT 1 NOT NULL,
	"last_used_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."supplier_item_aliases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."attendance_edit_requests" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."attendance_edit_requests" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."attendance_edit_requests" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."attendance_edit_requests" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."attendance_records" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."attendance_records" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."attendance_records" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."attendance_records" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."caja_movements" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."caja_movements" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."caja_movements" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."caja_movements" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."caja_sessions" ALTER COLUMN "opened_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."caja_sessions" ALTER COLUMN "closed_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."caja_sessions" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."caja_sessions" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."caja_sessions" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."caja_sessions" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."catalog_products" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."catalog_products" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."catalog_products" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."catalog_products" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."price_lists" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."price_lists" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."price_lists" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."price_lists" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."businesses" ALTER COLUMN "trial_ends_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."businesses" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."businesses" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."businesses" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."businesses" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."business_directory" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."business_directory" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."business_directory" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."business_directory" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."login_fallos" ALTER COLUMN "hasta" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."password_resets" ALTER COLUMN "expires_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."password_resets" ALTER COLUMN "used_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."password_resets" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."password_resets" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."password_resets" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."password_resets" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."registros_pendientes" ALTER COLUMN "expires_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."registros_pendientes" ALTER COLUMN "ultimo_envio_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."registros_pendientes" ALTER COLUMN "envio_dia_inicio" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."registros_pendientes" ALTER COLUMN "consumiendo_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."registros_pendientes" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."registros_pendientes" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."registros_pendientes" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."registros_pendientes" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."core_audit_logs" ALTER COLUMN "at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."core_audit_logs" ALTER COLUMN "at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."invitations" ALTER COLUMN "expires_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."invitations" ALTER COLUMN "accepted_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."invitations" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."invitations" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."invitations" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."invitations" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."refresh_tokens" ALTER COLUMN "expires_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."refresh_tokens" ALTER COLUMN "rotated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."refresh_tokens" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."refresh_tokens" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."refresh_tokens" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."refresh_tokens" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."roles" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."roles" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."roles" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."roles" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."users" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."users" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."users" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."users" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."ledger_accounts" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."ledger_accounts" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."ledger_accounts" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."ledger_accounts" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."ledger_conciliacion_pendientes" ALTER COLUMN "ultimo_fallo" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."ledger_conciliacion_pendientes" ALTER COLUMN "resuelto_en" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."ledger_conciliacion_pendientes" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."ledger_conciliacion_pendientes" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."ledger_conciliacion_pendientes" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."ledger_conciliacion_pendientes" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."ledger_journal_entries" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."ledger_journal_entries" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."ledger_journal_entries" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."ledger_journal_entries" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."core_parameters" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."core_parameters" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."core_parameters" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."core_parameters" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."core_tax_rates" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."core_tax_rates" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."core_tax_rates" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."core_tax_rates" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."customers" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."customers" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."customers" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."customers" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."delivery_zones" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."delivery_zones" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."delivery_zones" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."delivery_zones" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."discounts" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."discounts" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."discounts" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."discounts" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."einvoicing_habilitaciones" ALTER COLUMN "bloqueo_hasta" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."einvoicing_habilitaciones" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."einvoicing_habilitaciones" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."einvoicing_habilitaciones" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."einvoicing_habilitaciones" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."electronic_documents" ALTER COLUMN "enviado_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."electronic_documents" ALTER COLUMN "reconsultado_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."electronic_documents" ALTER COLUMN "bloqueo_hasta" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."electronic_documents" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."electronic_documents" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."electronic_documents" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."electronic_documents" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_e_documents" ALTER COLUMN "enviado_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_e_documents" ALTER COLUMN "reconsultado_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_e_documents" ALTER COLUMN "bloqueo_hasta" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_e_documents" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_e_documents" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_e_documents" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_e_documents" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_habilitaciones" ALTER COLUMN "bloqueo_hasta" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_habilitaciones" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_habilitaciones" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_habilitaciones" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_habilitaciones" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."employees" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."employees" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."employees" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."employees" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."positions" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."positions" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."positions" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."positions" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_accounts" ALTER COLUMN "last_reconciled_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_accounts" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_accounts" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_accounts" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_accounts" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_budgets" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_budgets" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_budgets" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_budgets" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_categories" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_categories" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_categories" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_categories" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_expenses" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_expenses" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_expenses" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_expenses" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_movements" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_movements" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_movements" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_movements" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_payable_payments" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_payable_payments" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_payables" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_payables" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_payables" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_payables" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_receivable_adjustments" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_receivable_adjustments" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_receivable_payments" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_receivable_payments" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_receivables" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_receivables" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_receivables" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_receivables" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_recurring_expenses" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_recurring_expenses" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."finance_recurring_expenses" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."finance_recurring_expenses" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payment_settlements" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payment_settlements" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payment_settlements" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payment_settlements" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."product_categories" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."product_categories" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."product_categories" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."product_categories" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."products" ALTER COLUMN "expires_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."products" ALTER COLUMN "merged_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."products" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."products" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."products" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."products" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."stock_items" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."stock_items" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."stock_items" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."stock_items" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."stock_lots" ALTER COLUMN "expires_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."stock_lots" ALTER COLUMN "received_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."stock_lots" ALTER COLUMN "received_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."stock_lots" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."stock_lots" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."stock_lots" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."stock_lots" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."stock_movements" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."stock_movements" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."stock_movements" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."stock_movements" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_deductions" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_deductions" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_deductions" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_deductions" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_liquidaciones" ALTER COLUMN "aprobada_en" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_liquidaciones" ALTER COLUMN "anulada_en" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_liquidaciones" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_liquidaciones" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_liquidaciones" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_liquidaciones" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_novedades" ALTER COLUMN "anulada_en" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_novedades" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_novedades" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_novedades" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_novedades" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_pagos_prestaciones" ALTER COLUMN "anulado_en" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_pagos_prestaciones" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_pagos_prestaciones" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_pagos_prestaciones" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_pagos_prestaciones" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_quincenas" ALTER COLUMN "anulada_en" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_quincenas" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_quincenas" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_quincenas" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_quincenas" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_runs" ALTER COLUMN "closed_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_runs" ALTER COLUMN "pago_declarado_en" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_runs" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_runs" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_runs" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_runs" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_settings" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_settings" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."payroll_settings" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."payroll_settings" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."bom_recipes" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."bom_recipes" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."bom_recipes" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."bom_recipes" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."production_orders" ALTER COLUMN "completed_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."production_orders" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."production_orders" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."production_orders" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."production_orders" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."purchase_order_receipts" ALTER COLUMN "at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."purchase_order_receipts" ALTER COLUMN "at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."purchase_orders" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."purchase_orders" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."purchase_orders" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."purchase_orders" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."restaurant_orders" ALTER COLUMN "sent_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."restaurant_orders" ALTER COLUMN "billed_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."restaurant_orders" ALTER COLUMN "closed_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."restaurant_orders" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."restaurant_orders" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."restaurant_orders" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."restaurant_orders" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."restaurant_tables" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."restaurant_tables" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."restaurant_tables" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."restaurant_tables" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ALTER COLUMN "procesando_hasta" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."offline_conflicts" ALTER COLUMN "sold_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."offline_conflicts" ALTER COLUMN "resolved_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."offline_conflicts" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."offline_conflicts" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."offline_conflicts" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."offline_conflicts" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."offline_reservations" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."offline_reservations" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."offline_reservations" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."offline_reservations" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."offline_sale_claims" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."offline_sale_claims" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."offline_sale_claims" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."offline_sale_claims" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."platform_settlements" ALTER COLUMN "voided_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."platform_settlements" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."platform_settlements" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."platform_settlements" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."platform_settlements" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_clientes" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_clientes" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_clientes" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_clientes" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_movimientos" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_movimientos" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_movimientos" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_movimientos" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."sale_faltantes" ALTER COLUMN "regularizado_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sale_returns" ALTER COLUMN "procesando_hasta" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sale_returns" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sale_returns" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."sale_returns" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sale_returns" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."sales" ALTER COLUMN "sold_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sales" ALTER COLUMN "offline_override_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sales" ALTER COLUMN "offline_override_regularizando_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sales" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sales" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."sales" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sales" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."sales_orders" ALTER COLUMN "closed_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sales_orders" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sales_orders" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."sales_orders" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sales_orders" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."fiscal_emitters" ALTER COLUMN "factura_set_aprobado_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."fiscal_emitters" ALTER COLUMN "pos_set_aprobado_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."fiscal_emitters" ALTER COLUMN "cert_vence_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."fiscal_emitters" ALTER COLUMN "cert_aviso_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."fiscal_emitters" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."fiscal_emitters" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."fiscal_emitters" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."fiscal_emitters" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."sedes" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sedes" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."sedes" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."sedes" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."suppliers" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."suppliers" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "app"."suppliers" ALTER COLUMN "updated_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "app"."suppliers" ALTER COLUMN "updated_at" SET DEFAULT now();--> statement-breakpoint
CREATE UNIQUE INDEX "billing_payment_methods_empresa_uq" ON "app"."billing_payment_methods" USING btree ("empresa_id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_payments_reference_uq" ON "app"."billing_payments" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "billing_payments_empresa_idx" ON "app"."billing_payments" USING btree ("empresa_id","created_at");--> statement-breakpoint
CREATE INDEX "billing_payments_subscription_idx" ON "app"."billing_payments" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "billing_payments_estado_idx" ON "app"."billing_payments" USING btree ("status","applied");--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_empresa_uq" ON "app"."subscriptions" USING btree ("empresa_id");--> statement-breakpoint
CREATE INDEX "subscriptions_status_idx" ON "app"."subscriptions" USING btree ("status","next_charge_at");--> statement-breakpoint
CREATE INDEX "invoice_scans_business_doc_idx" ON "app"."invoice_scans" USING btree ("business_id","supplier_doc_number","invoice_number");--> statement-breakpoint
CREATE INDEX "invoice_scans_business_created_idx" ON "app"."invoice_scans" USING btree ("business_id","created_at","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_scans_applied_uq" ON "app"."invoice_scans" USING btree ("business_id","supplier_doc_number","invoice_number") WHERE "app"."invoice_scans"."status" = 'applied' and "app"."invoice_scans"."supplier_doc_number" is not null and "app"."invoice_scans"."invoice_number" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_item_aliases_business_supplier_text_uq" ON "app"."supplier_item_aliases" USING btree ("business_id","supplier_id","raw_text");--> statement-breakpoint
CREATE INDEX "supplier_item_aliases_business_product_idx" ON "app"."supplier_item_aliases" USING btree ("business_id","product_id");--> statement-breakpoint
ALTER TABLE "app"."caja_movements" ADD CONSTRAINT "caja_movements_user_id_no_vacio" CHECK ("app"."caja_movements"."user_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."caja_movements" ADD CONSTRAINT "caja_movements_user_email_no_vacio" CHECK ("app"."caja_movements"."user_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."caja_sessions" ADD CONSTRAINT "caja_sessions_opened_by_id_no_vacio" CHECK ("app"."caja_sessions"."opened_by_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."caja_sessions" ADD CONSTRAINT "caja_sessions_opened_by_email_no_vacio" CHECK ("app"."caja_sessions"."opened_by_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."businesses" ADD CONSTRAINT "businesses_name_no_vacio" CHECK ("app"."businesses"."name" <> '');--> statement-breakpoint
ALTER TABLE "app"."businesses" ADD CONSTRAINT "businesses_db_name_no_vacio" CHECK ("app"."businesses"."db_name" <> '');--> statement-breakpoint
ALTER TABLE "app"."businesses" ADD CONSTRAINT "businesses_owner_email_no_vacio" CHECK ("app"."businesses"."owner_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."password_resets" ADD CONSTRAINT "password_resets_email_no_vacio" CHECK ("app"."password_resets"."email" <> '');--> statement-breakpoint
ALTER TABLE "app"."password_resets" ADD CONSTRAINT "password_resets_empresa_id_no_vacio" CHECK ("app"."password_resets"."empresa_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."password_resets" ADD CONSTRAINT "password_resets_db_name_no_vacio" CHECK ("app"."password_resets"."db_name" <> '');--> statement-breakpoint
ALTER TABLE "app"."password_resets" ADD CONSTRAINT "password_resets_user_id_no_vacio" CHECK ("app"."password_resets"."user_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."password_resets" ADD CONSTRAINT "password_resets_token_hash_no_vacio" CHECK ("app"."password_resets"."token_hash" <> '');--> statement-breakpoint
ALTER TABLE "app"."core_audit_logs" ADD CONSTRAINT "core_audit_logs_method_no_vacio" CHECK ("app"."core_audit_logs"."method" <> '');--> statement-breakpoint
ALTER TABLE "app"."core_audit_logs" ADD CONSTRAINT "core_audit_logs_path_no_vacio" CHECK ("app"."core_audit_logs"."path" <> '');--> statement-breakpoint
ALTER TABLE "app"."invitations" ADD CONSTRAINT "invitations_email_no_vacio" CHECK ("app"."invitations"."email" <> '');--> statement-breakpoint
ALTER TABLE "app"."invitations" ADD CONSTRAINT "invitations_role_no_vacio" CHECK ("app"."invitations"."role" <> '');--> statement-breakpoint
ALTER TABLE "app"."invitations" ADD CONSTRAINT "invitations_token_hash_no_vacio" CHECK ("app"."invitations"."token_hash" <> '');--> statement-breakpoint
ALTER TABLE "app"."refresh_tokens" ADD CONSTRAINT "refresh_tokens_jti_no_vacio" CHECK ("app"."refresh_tokens"."jti" <> '');--> statement-breakpoint
ALTER TABLE "app"."users" ADD CONSTRAINT "users_email_no_vacio" CHECK ("app"."users"."email" <> '');--> statement-breakpoint
ALTER TABLE "app"."users" ADD CONSTRAINT "users_password_hash_no_vacio" CHECK ("app"."users"."password_hash" <> '');--> statement-breakpoint
ALTER TABLE "app"."users" ADD CONSTRAINT "users_name_no_vacio" CHECK ("app"."users"."name" <> '');--> statement-breakpoint
ALTER TABLE "app"."users" ADD CONSTRAINT "users_role_no_vacio" CHECK ("app"."users"."role" <> '');--> statement-breakpoint
ALTER TABLE "app"."ledger_journal_entries" ADD CONSTRAINT "ledger_journal_entries_number_no_vacio" CHECK ("app"."ledger_journal_entries"."number" <> '');--> statement-breakpoint
ALTER TABLE "app"."ledger_journal_entries" ADD CONSTRAINT "ledger_journal_entries_date_no_vacio" CHECK ("app"."ledger_journal_entries"."date" <> '');--> statement-breakpoint
ALTER TABLE "app"."ledger_journal_entries" ADD CONSTRAINT "ledger_journal_entries_source_type_no_vacio" CHECK ("app"."ledger_journal_entries"."source_type" <> '');--> statement-breakpoint
ALTER TABLE "app"."ledger_journal_lines" ADD CONSTRAINT "ledger_journal_lines_account_code_no_vacio" CHECK ("app"."ledger_journal_lines"."account_code" <> '');--> statement-breakpoint
ALTER TABLE "app"."ledger_journal_lines" ADD CONSTRAINT "ledger_journal_lines_account_name_no_vacio" CHECK ("app"."ledger_journal_lines"."account_name" <> '');--> statement-breakpoint
ALTER TABLE "app"."core_parameters" ADD CONSTRAINT "core_parameters_key_no_vacio" CHECK ("app"."core_parameters"."key" <> '');--> statement-breakpoint
ALTER TABLE "app"."core_parameters" ADD CONSTRAINT "core_parameters_label_no_vacio" CHECK ("app"."core_parameters"."label" <> '');--> statement-breakpoint
ALTER TABLE "app"."core_parameters" ADD CONSTRAINT "core_parameters_effective_from_no_vacio" CHECK ("app"."core_parameters"."effective_from" <> '');--> statement-breakpoint
ALTER TABLE "app"."core_tax_rates" ADD CONSTRAINT "core_tax_rates_code_no_vacio" CHECK ("app"."core_tax_rates"."code" <> '');--> statement-breakpoint
ALTER TABLE "app"."core_tax_rates" ADD CONSTRAINT "core_tax_rates_effective_from_no_vacio" CHECK ("app"."core_tax_rates"."effective_from" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_accounts" ADD CONSTRAINT "finance_accounts_name_no_vacio" CHECK ("app"."finance_accounts"."name" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_budgets" ADD CONSTRAINT "finance_budgets_name_no_vacio" CHECK ("app"."finance_budgets"."name" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_budgets" ADD CONSTRAINT "finance_budgets_created_by_email_no_vacio" CHECK ("app"."finance_budgets"."created_by_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_categories" ADD CONSTRAINT "finance_categories_name_no_vacio" CHECK ("app"."finance_categories"."name" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_expenses" ADD CONSTRAINT "finance_expenses_category_name_no_vacio" CHECK ("app"."finance_expenses"."category_name" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_expenses" ADD CONSTRAINT "finance_expenses_concept_no_vacio" CHECK ("app"."finance_expenses"."concept" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_expenses" ADD CONSTRAINT "finance_expenses_date_no_vacio" CHECK ("app"."finance_expenses"."date" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_expenses" ADD CONSTRAINT "finance_expenses_created_by_email_no_vacio" CHECK ("app"."finance_expenses"."created_by_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_movements" ADD CONSTRAINT "finance_movements_date_no_vacio" CHECK ("app"."finance_movements"."date" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_movements" ADD CONSTRAINT "finance_movements_concept_no_vacio" CHECK ("app"."finance_movements"."concept" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_movements" ADD CONSTRAINT "finance_movements_created_by_email_no_vacio" CHECK ("app"."finance_movements"."created_by_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_payables" ADD CONSTRAINT "finance_payables_supplier_name_no_vacio" CHECK ("app"."finance_payables"."supplier_name" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_payables" ADD CONSTRAINT "finance_payables_issue_date_no_vacio" CHECK ("app"."finance_payables"."issue_date" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_payables" ADD CONSTRAINT "finance_payables_due_date_no_vacio" CHECK ("app"."finance_payables"."due_date" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_payables" ADD CONSTRAINT "finance_payables_created_by_email_no_vacio" CHECK ("app"."finance_payables"."created_by_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_receivables" ADD CONSTRAINT "finance_receivables_customer_name_no_vacio" CHECK ("app"."finance_receivables"."customer_name" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_receivables" ADD CONSTRAINT "finance_receivables_issue_date_no_vacio" CHECK ("app"."finance_receivables"."issue_date" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_receivables" ADD CONSTRAINT "finance_receivables_due_date_no_vacio" CHECK ("app"."finance_receivables"."due_date" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_receivables" ADD CONSTRAINT "finance_receivables_created_by_email_no_vacio" CHECK ("app"."finance_receivables"."created_by_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_recurring_expenses" ADD CONSTRAINT "finance_recurring_expenses_category_name_no_vacio" CHECK ("app"."finance_recurring_expenses"."category_name" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_recurring_expenses" ADD CONSTRAINT "finance_recurring_expenses_concept_no_vacio" CHECK ("app"."finance_recurring_expenses"."concept" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_recurring_expenses" ADD CONSTRAINT "finance_recurring_expenses_start_date_no_vacio" CHECK ("app"."finance_recurring_expenses"."start_date" <> '');--> statement-breakpoint
ALTER TABLE "app"."finance_recurring_expenses" ADD CONSTRAINT "finance_recurring_expenses_created_by_email_no_vacio" CHECK ("app"."finance_recurring_expenses"."created_by_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."payment_settlements" ADD CONSTRAINT "payment_settlements_date_no_vacio" CHECK ("app"."payment_settlements"."date" <> '');--> statement-breakpoint
ALTER TABLE "app"."payment_settlements" ADD CONSTRAINT "payment_settlements_key_no_vacio" CHECK ("app"."payment_settlements"."key" <> '');--> statement-breakpoint
ALTER TABLE "app"."payment_settlements" ADD CONSTRAINT "payment_settlements_created_by_email_no_vacio" CHECK ("app"."payment_settlements"."created_by_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."product_categories" ADD CONSTRAINT "product_categories_name_no_vacio" CHECK ("app"."product_categories"."name" <> '');--> statement-breakpoint
ALTER TABLE "app"."products" ADD CONSTRAINT "products_sku_no_vacio" CHECK ("app"."products"."sku" <> '');--> statement-breakpoint
ALTER TABLE "app"."products" ADD CONSTRAINT "products_name_no_vacio" CHECK ("app"."products"."name" <> '');--> statement-breakpoint
ALTER TABLE "app"."products" ADD CONSTRAINT "products_unit_no_vacio" CHECK ("app"."products"."unit" <> '');--> statement-breakpoint
ALTER TABLE "app"."stock_lots" ADD CONSTRAINT "stock_lots_lot_code_no_vacio" CHECK ("app"."stock_lots"."lot_code" <> '');--> statement-breakpoint
ALTER TABLE "app"."stock_movements" ADD CONSTRAINT "stock_movements_user_id_no_vacio" CHECK ("app"."stock_movements"."user_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ADD CONSTRAINT "notas_sin_referencia_doc_number_no_vacio" CHECK ("app"."notas_sin_referencia"."doc_number" <> '');--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ADD CONSTRAINT "notas_sin_referencia_desde_no_vacio" CHECK ("app"."notas_sin_referencia"."desde" <> '');--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ADD CONSTRAINT "notas_sin_referencia_hasta_no_vacio" CHECK ("app"."notas_sin_referencia"."hasta" <> '');--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ADD CONSTRAINT "notas_sin_referencia_reason_no_vacio" CHECK ("app"."notas_sin_referencia"."reason" <> '');--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ADD CONSTRAINT "notas_sin_referencia_idempotency_key_no_vacio" CHECK ("app"."notas_sin_referencia"."idempotency_key" <> '');--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ADD CONSTRAINT "notas_sin_referencia_user_id_no_vacio" CHECK ("app"."notas_sin_referencia"."user_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."notas_sin_referencia" ADD CONSTRAINT "notas_sin_referencia_user_email_no_vacio" CHECK ("app"."notas_sin_referencia"."user_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."offline_reservations" ADD CONSTRAINT "offline_reservations_user_id_no_vacio" CHECK ("app"."offline_reservations"."user_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."offline_reservations" ADD CONSTRAINT "offline_reservations_user_email_no_vacio" CHECK ("app"."offline_reservations"."user_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."offline_reservations" ADD CONSTRAINT "offline_reservations_device_id_no_vacio" CHECK ("app"."offline_reservations"."device_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."offline_reservations" ADD CONSTRAINT "offline_reservations_prefix_no_vacio" CHECK ("app"."offline_reservations"."prefix" <> '');--> statement-breakpoint
ALTER TABLE "app"."offline_sale_claims" ADD CONSTRAINT "offline_sale_claims_sale_number_no_vacio" CHECK ("app"."offline_sale_claims"."sale_number" <> '');--> statement-breakpoint
ALTER TABLE "app"."offline_sale_claims" ADD CONSTRAINT "offline_sale_claims_user_id_no_vacio" CHECK ("app"."offline_sale_claims"."user_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."platform_settlements" ADD CONSTRAINT "platform_settlements_date_no_vacio" CHECK ("app"."platform_settlements"."date" <> '');--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_movimientos" ADD CONSTRAINT "saldo_favor_movimientos_source_type_no_vacio" CHECK ("app"."saldo_favor_movimientos"."source_type" <> '');--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_movimientos" ADD CONSTRAINT "saldo_favor_movimientos_source_id_no_vacio" CHECK ("app"."saldo_favor_movimientos"."source_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."saldo_favor_movimientos" ADD CONSTRAINT "saldo_favor_movimientos_fecha_no_vacio" CHECK ("app"."saldo_favor_movimientos"."fecha" <> '');--> statement-breakpoint
ALTER TABLE "app"."sale_components" ADD CONSTRAINT "sale_components_sku_no_vacio" CHECK ("app"."sale_components"."sku" <> '');--> statement-breakpoint
ALTER TABLE "app"."sale_components" ADD CONSTRAINT "sale_components_name_no_vacio" CHECK ("app"."sale_components"."name" <> '');--> statement-breakpoint
ALTER TABLE "app"."sale_components" ADD CONSTRAINT "sale_components_unit_no_vacio" CHECK ("app"."sale_components"."unit" <> '');--> statement-breakpoint
ALTER TABLE "app"."sale_lines" ADD CONSTRAINT "sale_lines_sku_no_vacio" CHECK ("app"."sale_lines"."sku" <> '');--> statement-breakpoint
ALTER TABLE "app"."sale_lines" ADD CONSTRAINT "sale_lines_name_no_vacio" CHECK ("app"."sale_lines"."name" <> '');--> statement-breakpoint
ALTER TABLE "app"."sale_lines" ADD CONSTRAINT "sale_lines_unit_no_vacio" CHECK ("app"."sale_lines"."unit" <> '');--> statement-breakpoint
ALTER TABLE "app"."sale_returns" ADD CONSTRAINT "sale_returns_sale_number_no_vacio" CHECK ("app"."sale_returns"."sale_number" <> '');--> statement-breakpoint
ALTER TABLE "app"."sale_returns" ADD CONSTRAINT "sale_returns_user_id_no_vacio" CHECK ("app"."sale_returns"."user_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."sale_returns" ADD CONSTRAINT "sale_returns_user_email_no_vacio" CHECK ("app"."sale_returns"."user_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."sales" ADD CONSTRAINT "sales_sale_number_no_vacio" CHECK ("app"."sales"."sale_number" <> '');--> statement-breakpoint
ALTER TABLE "app"."sales" ADD CONSTRAINT "sales_cashier_id_no_vacio" CHECK ("app"."sales"."cashier_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."sales" ADD CONSTRAINT "sales_cashier_email_no_vacio" CHECK ("app"."sales"."cashier_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."sales" ADD CONSTRAINT "sales_offline_override_by_user_id_no_vacio" CHECK ("app"."sales"."offline_override_by_user_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."sales" ADD CONSTRAINT "sales_platform_external_id_no_vacio" CHECK ("app"."sales"."platform_external_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."sales_orders" ADD CONSTRAINT "sales_orders_order_number_no_vacio" CHECK ("app"."sales_orders"."order_number" <> '');--> statement-breakpoint
ALTER TABLE "app"."sales_orders" ADD CONSTRAINT "sales_orders_opened_by_id_no_vacio" CHECK ("app"."sales_orders"."opened_by_id" <> '');--> statement-breakpoint
ALTER TABLE "app"."sales_orders" ADD CONSTRAINT "sales_orders_opened_by_email_no_vacio" CHECK ("app"."sales_orders"."opened_by_email" <> '');--> statement-breakpoint
ALTER TABLE "app"."sedes" ADD CONSTRAINT "sedes_code_no_vacio" CHECK ("app"."sedes"."code" <> '');--> statement-breakpoint
ALTER TABLE "app"."sedes" ADD CONSTRAINT "sedes_name_no_vacio" CHECK ("app"."sedes"."name" <> '');--> statement-breakpoint
CREATE POLICY "billing_payment_methods_control" ON "app"."billing_payment_methods" AS PERMISSIVE FOR ALL TO "booki_app" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "billing_payments_control" ON "app"."billing_payments" AS PERMISSIVE FOR ALL TO "booki_app" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "subscriptions_control" ON "app"."subscriptions" AS PERMISSIVE FOR ALL TO "booki_app" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "invoice_scans_aislamiento" ON "app"."invoice_scans" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "supplier_item_aliases_aislamiento" ON "app"."supplier_item_aliases" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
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
