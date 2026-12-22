CREATE TABLE "app"."attendance_edit_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."attendance_edit_requests_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"sede_id" text NOT NULL,
	"employee_id" text NOT NULL,
	"employee_name" text NOT NULL,
	"work_date" text NOT NULL,
	"current_check_in" text,
	"current_check_out" text,
	"proposed_check_in" text,
	"proposed_check_out" text,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_by_email" text,
	"resolved_by_email" text,
	"resolution_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_edit_requests_employee_id_no_vacio" CHECK ("app"."attendance_edit_requests"."employee_id" <> ''),
	CONSTRAINT "attendance_edit_requests_employee_name_no_vacio" CHECK ("app"."attendance_edit_requests"."employee_name" <> ''),
	CONSTRAINT "attendance_edit_requests_work_date_no_vacio" CHECK ("app"."attendance_edit_requests"."work_date" <> ''),
	CONSTRAINT "attendance_edit_requests_reason_no_vacio" CHECK ("app"."attendance_edit_requests"."reason" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."attendance_edit_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."attendance_records" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."attendance_records_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"sede_id" text NOT NULL,
	"employee_id" text NOT NULL,
	"employee_name" text NOT NULL,
	"work_date" text NOT NULL,
	"check_in" text,
	"check_out" text,
	"hours" numeric DEFAULT 0 NOT NULL,
	"note" text,
	"registered_by_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_records_employee_id_no_vacio" CHECK ("app"."attendance_records"."employee_id" <> ''),
	CONSTRAINT "attendance_records_employee_name_no_vacio" CHECK ("app"."attendance_records"."employee_name" <> ''),
	CONSTRAINT "attendance_records_work_date_no_vacio" CHECK ("app"."attendance_records"."work_date" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."attendance_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."einvoicing_habilitaciones" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."einvoicing_habilitaciones_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"emisor_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"clase" text NOT NULL,
	"conjunto" jsonb NOT NULL,
	"bloqueo" text,
	"bloqueo_hasta" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "einvoicing_habilitaciones_emisor_id_no_vacio" CHECK ("app"."einvoicing_habilitaciones"."emisor_id" <> ''),
	CONSTRAINT "einvoicing_habilitaciones_sede_id_no_vacio" CHECK ("app"."einvoicing_habilitaciones"."sede_id" <> ''),
	CONSTRAINT "einvoicing_habilitaciones_clase_no_vacio" CHECK ("app"."einvoicing_habilitaciones"."clase" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."einvoicing_habilitaciones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."electronic_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."electronic_documents_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"type" text NOT NULL,
	"sale_id" text,
	"sede_id" text NOT NULL,
	"prefix" text,
	"number" bigint NOT NULL,
	"full_number" text NOT NULL,
	"issue_date" text NOT NULL,
	"issue_time" text NOT NULL,
	"emisor" jsonb,
	"adquiriente" jsonb,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"taxable_base" numeric DEFAULT 0 NOT NULL,
	"iva_total" numeric DEFAULT 0 NOT NULL,
	"tax_exclusive_amount" numeric,
	"inc_total" numeric,
	"ica_total" numeric,
	"bag_tax_total" numeric,
	"tax_inclusive_amount" numeric,
	"charges" jsonb,
	"charge_total" numeric,
	"payable_amount" numeric,
	"tipo_ambiente" text,
	"aviso" text,
	"discount_total" numeric DEFAULT 0 NOT NULL,
	"total" numeric NOT NULL,
	"forma_pago" text DEFAULT '1' NOT NULL,
	"medio_pago" text,
	"resolution" jsonb,
	"venta_fiscal" text,
	"caja_venta" jsonb,
	"fabricante" jsonb,
	"pagos" jsonb,
	"reason" text,
	"reference_number" text,
	"reference_cufe" text,
	"reference_id" text,
	"discrepancy_code" text,
	"reference_issue_date" text,
	"reference_scheme" text,
	"reference_type" text,
	"origen_nota" text,
	"nota_de_venta" text,
	"period" jsonb,
	"asignaciones" jsonb,
	"candado_notas" jsonb,
	"cufe" text,
	"qr_url" text,
	"signature" text,
	"dian_status" text DEFAULT 'draft' NOT NULL,
	"technical_provider" text,
	"xml_url" text,
	"track_id" text,
	"zip_key" text,
	"respuesta_dian" jsonb,
	"xml_path" text,
	"pdf_path" text,
	"attached_path" text,
	"entrega_dian" jsonb,
	"correo_entrega" jsonb,
	"entrega_contingencia" jsonb,
	"rechazo_motivo" text,
	"intentos" integer DEFAULT 0,
	"envios_con_respuesta" integer DEFAULT 0,
	"enviado_at" timestamp with time zone,
	"reconsultado_at" timestamp with time zone,
	"bloqueo_transmision" text,
	"ultimo_intento_sin_red" jsonb,
	"bloqueo_hasta" timestamp with time zone,
	"contingencia" jsonb,
	"created_by_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "electronic_documents_type_no_vacio" CHECK ("app"."electronic_documents"."type" <> ''),
	CONSTRAINT "electronic_documents_sede_id_no_vacio" CHECK ("app"."electronic_documents"."sede_id" <> ''),
	CONSTRAINT "electronic_documents_full_number_no_vacio" CHECK ("app"."electronic_documents"."full_number" <> ''),
	CONSTRAINT "electronic_documents_issue_date_no_vacio" CHECK ("app"."electronic_documents"."issue_date" <> ''),
	CONSTRAINT "electronic_documents_issue_time_no_vacio" CHECK ("app"."electronic_documents"."issue_time" <> ''),
	CONSTRAINT "electronic_documents_created_by_email_no_vacio" CHECK ("app"."electronic_documents"."created_by_email" <> ''),
	CONSTRAINT "electronic_documents_importes_no_negativos" CHECK ("app"."electronic_documents"."taxable_base" >= 0 and "app"."electronic_documents"."iva_total" >= 0 and "app"."electronic_documents"."discount_total" >= 0 and "app"."electronic_documents"."total" >= 0
          and ("app"."electronic_documents"."tax_exclusive_amount" is null or "app"."electronic_documents"."tax_exclusive_amount" >= 0)
          and ("app"."electronic_documents"."inc_total" is null or "app"."electronic_documents"."inc_total" >= 0)
          and ("app"."electronic_documents"."ica_total" is null or "app"."electronic_documents"."ica_total" >= 0)
          and ("app"."electronic_documents"."bag_tax_total" is null or "app"."electronic_documents"."bag_tax_total" >= 0)
          and ("app"."electronic_documents"."tax_inclusive_amount" is null or "app"."electronic_documents"."tax_inclusive_amount" >= 0)
          and ("app"."electronic_documents"."charge_total" is null or "app"."electronic_documents"."charge_total" >= 0)
          and ("app"."electronic_documents"."payable_amount" is null or "app"."electronic_documents"."payable_amount" >= 0))
);
--> statement-breakpoint
ALTER TABLE "app"."electronic_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payroll_e_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."payroll_e_documents_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"sede_id" text NOT NULL,
	"emisor" jsonb NOT NULL,
	"empleado" jsonb NOT NULL,
	"periodo" text NOT NULL,
	"tipo_xml" text NOT NULL,
	"tipo_nota" integer,
	"prefix" text NOT NULL,
	"number" bigint NOT NULL,
	"full_number" text NOT NULL,
	"issue_date" text NOT NULL,
	"issue_time" text NOT NULL,
	"tipo_ambiente" text NOT NULL,
	"cune" text NOT NULL,
	"totales" jsonb,
	"predecesor" jsonb,
	"vigente" boolean DEFAULT true NOT NULL,
	"raiz_id" text,
	"superado" boolean,
	"pendiente_cierre_predecesor" boolean,
	"ocupa_predecesor" boolean,
	"dian_status" text DEFAULT 'draft' NOT NULL,
	"xml_path" text,
	"track_id" text,
	"zip_key" text,
	"respuesta_dian" jsonb,
	"rechazo_motivo" text,
	"intentos" integer DEFAULT 0,
	"enviado_at" timestamp with time zone,
	"reconsultado_at" timestamp with time zone,
	"bloqueo_transmision" text,
	"bloqueo_hasta" timestamp with time zone,
	"ultimo_intento_sin_red" jsonb,
	"created_by_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_e_documents_sede_id_no_vacio" CHECK ("app"."payroll_e_documents"."sede_id" <> ''),
	CONSTRAINT "payroll_e_documents_periodo_no_vacio" CHECK ("app"."payroll_e_documents"."periodo" <> ''),
	CONSTRAINT "payroll_e_documents_tipo_xml_no_vacio" CHECK ("app"."payroll_e_documents"."tipo_xml" <> ''),
	CONSTRAINT "payroll_e_documents_prefix_no_vacio" CHECK ("app"."payroll_e_documents"."prefix" <> ''),
	CONSTRAINT "payroll_e_documents_full_number_no_vacio" CHECK ("app"."payroll_e_documents"."full_number" <> ''),
	CONSTRAINT "payroll_e_documents_issue_date_no_vacio" CHECK ("app"."payroll_e_documents"."issue_date" <> ''),
	CONSTRAINT "payroll_e_documents_issue_time_no_vacio" CHECK ("app"."payroll_e_documents"."issue_time" <> ''),
	CONSTRAINT "payroll_e_documents_tipo_ambiente_no_vacio" CHECK ("app"."payroll_e_documents"."tipo_ambiente" <> ''),
	CONSTRAINT "payroll_e_documents_cune_no_vacio" CHECK ("app"."payroll_e_documents"."cune" <> ''),
	CONSTRAINT "payroll_e_documents_created_by_email_no_vacio" CHECK ("app"."payroll_e_documents"."created_by_email" <> ''),
	CONSTRAINT "payroll_e_documents_number_positivo" CHECK ("app"."payroll_e_documents"."number" >= 1)
);
--> statement-breakpoint
ALTER TABLE "app"."payroll_e_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payroll_habilitaciones" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."payroll_habilitaciones_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"emisor_id" text NOT NULL,
	"sede_id" text NOT NULL,
	"conjunto" jsonb NOT NULL,
	"bloqueo" text,
	"bloqueo_hasta" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_habilitaciones_emisor_id_no_vacio" CHECK ("app"."payroll_habilitaciones"."emisor_id" <> ''),
	CONSTRAINT "payroll_habilitaciones_sede_id_no_vacio" CHECK ("app"."payroll_habilitaciones"."sede_id" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."payroll_habilitaciones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."employees" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"doc_type" text DEFAULT 'CC' NOT NULL,
	"doc_number" text NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"birth_date" text,
	"gender" text,
	"phone" text,
	"email" text,
	"address" text,
	"city" text,
	"emergency_contact_name" text,
	"emergency_contact_phone" text,
	"position_id" text,
	"position_name" text,
	"sede_id" text,
	"contract_type" text DEFAULT 'indefinido' NOT NULL,
	"hire_date" text,
	"end_date" text,
	"salary" numeric,
	"salary_type" text,
	"work_schedule" text,
	"eps" text,
	"afp" text,
	"arl" text,
	"arl_risk_level" text,
	"compensation_fund" text,
	"severance_fund" text,
	"bank" text,
	"account_type" text,
	"account_number" text,
	"documents" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'activo' NOT NULL,
	"termination_date" text,
	"termination_reason" text,
	"user_id" text,
	"notes" text,
	"second_last_name" text,
	"other_names" text,
	"doc_type_dian" text,
	"tipo_trabajador" text,
	"sub_tipo_trabajador" text,
	"alto_riesgo_pension" boolean,
	"tipo_contrato_dian" text,
	"municipio_dane_trabajo" text,
	"direccion_trabajo" text,
	"medio_pago" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_doc_number_no_vacio" CHECK ("app"."employees"."doc_number" <> ''),
	CONSTRAINT "employees_first_name_no_vacio" CHECK ("app"."employees"."first_name" <> ''),
	CONSTRAINT "employees_last_name_no_vacio" CHECK ("app"."employees"."last_name" <> ''),
	CONSTRAINT "employees_salary_no_negativo" CHECK ("app"."employees"."salary" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."employees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."positions" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "positions_name_no_vacio" CHECK ("app"."positions"."name" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."positions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payroll_deductions" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."payroll_deductions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"employee_id" text NOT NULL,
	"employee_name" text NOT NULL,
	"doc_number" text,
	"sede_id" text,
	"concept" text NOT NULL,
	"amount" numeric NOT NULL,
	"date" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"source_id" text,
	"source_id_anulado" text,
	"note" text,
	"created_by_email" text,
	"approved_by_email" text,
	"applied_run_id" text,
	"applied_period" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_deductions_amount_no_negativo" CHECK ("app"."payroll_deductions"."amount" >= 0),
	CONSTRAINT "payroll_deductions_employee_id_no_vacio" CHECK ("app"."payroll_deductions"."employee_id" <> ''),
	CONSTRAINT "payroll_deductions_employee_name_no_vacio" CHECK ("app"."payroll_deductions"."employee_name" <> ''),
	CONSTRAINT "payroll_deductions_concept_no_vacio" CHECK ("app"."payroll_deductions"."concept" <> ''),
	CONSTRAINT "payroll_deductions_date_no_vacio" CHECK ("app"."payroll_deductions"."date" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."payroll_deductions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payroll_liquidaciones" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."payroll_liquidaciones_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"employee_id" text NOT NULL,
	"employee_name" text,
	"sede_id" text,
	"fecha_inicio" text NOT NULL,
	"fecha_retiro" text NOT NULL,
	"motivo" text NOT NULL,
	"contract_type" text,
	"salario_base" numeric NOT NULL,
	"salary_type" text DEFAULT 'ordinario' NOT NULL,
	"breakdown" jsonb NOT NULL,
	"estado" text DEFAULT 'borrador' NOT NULL,
	"pago_medio" text,
	"pago_fecha" text,
	"creada_por" text,
	"aprobada_por" text,
	"aprobada_en" timestamp with time zone,
	"anulada_por" text,
	"anulada_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_liquidaciones_employee_id_no_vacio" CHECK ("app"."payroll_liquidaciones"."employee_id" <> ''),
	CONSTRAINT "payroll_liquidaciones_fecha_inicio_no_vacio" CHECK ("app"."payroll_liquidaciones"."fecha_inicio" <> ''),
	CONSTRAINT "payroll_liquidaciones_fecha_retiro_no_vacio" CHECK ("app"."payroll_liquidaciones"."fecha_retiro" <> ''),
	CONSTRAINT "payroll_liquidaciones_motivo_no_vacio" CHECK ("app"."payroll_liquidaciones"."motivo" <> ''),
	CONSTRAINT "payroll_liquidaciones_salary_type_no_vacio" CHECK ("app"."payroll_liquidaciones"."salary_type" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."payroll_liquidaciones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payroll_novedades" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."payroll_novedades_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"employee_id" text NOT NULL,
	"employee_name" text,
	"sede_id" text,
	"tipo" text NOT NULL,
	"fecha_inicio" text NOT NULL,
	"fecha_fin" text NOT NULL,
	"dias_previos_prorroga" numeric,
	"dias_habiles" numeric,
	"salario_promedio" numeric,
	"observacion" text,
	"estado" text DEFAULT 'activa' NOT NULL,
	"creada_por" text,
	"anulada_por" text,
	"anulada_en" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_novedades_employee_id_no_vacio" CHECK ("app"."payroll_novedades"."employee_id" <> ''),
	CONSTRAINT "payroll_novedades_fecha_inicio_no_vacio" CHECK ("app"."payroll_novedades"."fecha_inicio" <> ''),
	CONSTRAINT "payroll_novedades_fecha_fin_no_vacio" CHECK ("app"."payroll_novedades"."fecha_fin" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."payroll_novedades" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payroll_pagos_prestaciones" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."payroll_pagos_prestaciones_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"employee_id" text NOT NULL,
	"employee_name" text,
	"sede_id" text,
	"tipo" text NOT NULL,
	"monto" numeric NOT NULL,
	"retencion_fuente" numeric DEFAULT 0 NOT NULL,
	"periodo_desde" text NOT NULL,
	"periodo_hasta" text NOT NULL,
	"dias" numeric NOT NULL,
	"pago_medio" text NOT NULL,
	"pago_fecha" text NOT NULL,
	"destino" text,
	"fondo" text,
	"observacion" text,
	"estado" text DEFAULT 'registrado' NOT NULL,
	"registrado_por" text,
	"anulado_por" text,
	"anulado_en" timestamp with time zone,
	"motivo_anulacion" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_pagos_prestaciones_employee_id_no_vacio" CHECK ("app"."payroll_pagos_prestaciones"."employee_id" <> ''),
	CONSTRAINT "payroll_pagos_prestaciones_periodo_desde_no_vacio" CHECK ("app"."payroll_pagos_prestaciones"."periodo_desde" <> ''),
	CONSTRAINT "payroll_pagos_prestaciones_periodo_hasta_no_vacio" CHECK ("app"."payroll_pagos_prestaciones"."periodo_hasta" <> ''),
	CONSTRAINT "payroll_pagos_prestaciones_pago_medio_no_vacio" CHECK ("app"."payroll_pagos_prestaciones"."pago_medio" <> ''),
	CONSTRAINT "payroll_pagos_prestaciones_pago_fecha_no_vacio" CHECK ("app"."payroll_pagos_prestaciones"."pago_fecha" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."payroll_pagos_prestaciones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payroll_quincena_lineas" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."payroll_quincena_lineas_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"quincena_id" text NOT NULL,
	"period" text NOT NULL,
	"estado" text NOT NULL,
	"employee_id" text NOT NULL,
	"employee_name" text,
	"sede_id" text,
	"dias" numeric NOT NULL,
	"sueldo" numeric NOT NULL,
	"auxilio_transporte" numeric DEFAULT 0 NOT NULL,
	"recargos" numeric DEFAULT 0 NOT NULL,
	"horas_extra" numeric DEFAULT 0 NOT NULL,
	"salud" numeric DEFAULT 0 NOT NULL,
	"pension" numeric DEFAULT 0 NOT NULL,
	"fsp" numeric DEFAULT 0 NOT NULL,
	"neto" numeric NOT NULL,
	CONSTRAINT "payroll_quincena_lineas_employee_id_no_vacio" CHECK ("app"."payroll_quincena_lineas"."employee_id" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."payroll_quincena_lineas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payroll_quincenas" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."payroll_quincenas_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"period" text NOT NULL,
	"coverage" text DEFAULT 'all' NOT NULL,
	"sede_id" text,
	"estado" text DEFAULT 'pagada' NOT NULL,
	"pago_medio" text NOT NULL,
	"pago_fecha" text NOT NULL,
	"total" numeric NOT NULL,
	"registrada_por" text,
	"anulada_por" text,
	"anulada_en" timestamp with time zone,
	"motivo_anulacion" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_quincenas_period_no_vacio" CHECK ("app"."payroll_quincenas"."period" <> ''),
	CONSTRAINT "payroll_quincenas_coverage_no_vacio" CHECK ("app"."payroll_quincenas"."coverage" <> ''),
	CONSTRAINT "payroll_quincenas_pago_medio_no_vacio" CHECK ("app"."payroll_quincenas"."pago_medio" <> ''),
	CONSTRAINT "payroll_quincenas_pago_fecha_no_vacio" CHECK ("app"."payroll_quincenas"."pago_fecha" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."payroll_quincenas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payroll_run_slips" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."payroll_run_slips_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"run_id" text NOT NULL,
	"employee_id" text NOT NULL,
	"employee_name" text NOT NULL,
	"doc_number" text,
	"position_name" text,
	"sede_id" text,
	"salario_base" numeric NOT NULL,
	"salary_type" text NOT NULL,
	"arl_risk_level" text,
	"dias_trabajados" numeric NOT NULL,
	"breakdown" jsonb NOT NULL,
	"otras_deducciones_detalle" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pagado_quincena" numeric DEFAULT 0,
	"total_devengado" numeric NOT NULL,
	"total_deducciones" numeric NOT NULL,
	"neto_pagar" numeric NOT NULL,
	"costo_empleador" numeric NOT NULL,
	"alertas" jsonb DEFAULT '[]'::jsonb,
	CONSTRAINT "payroll_run_slips_employee_id_no_vacio" CHECK ("app"."payroll_run_slips"."employee_id" <> ''),
	CONSTRAINT "payroll_run_slips_employee_name_no_vacio" CHECK ("app"."payroll_run_slips"."employee_name" <> ''),
	CONSTRAINT "payroll_run_slips_salary_type_no_vacio" CHECK ("app"."payroll_run_slips"."salary_type" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."payroll_run_slips" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payroll_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."payroll_runs_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"period" text NOT NULL,
	"label" text,
	"sede_id" text,
	"coverage" text DEFAULT 'all' NOT NULL,
	"status" text DEFAULT 'borrador' NOT NULL,
	"closed_at" timestamp with time zone,
	"pago_medio" text,
	"pago_fecha" text,
	"pago_declarado_por" text,
	"pago_declarado_en" timestamp with time zone,
	"totals_devengado" numeric DEFAULT 0 NOT NULL,
	"totals_deducciones" numeric DEFAULT 0 NOT NULL,
	"totals_neto" numeric DEFAULT 0 NOT NULL,
	"totals_aportes" numeric DEFAULT 0 NOT NULL,
	"totals_provisiones" numeric DEFAULT 0 NOT NULL,
	"totals_costo" numeric DEFAULT 0 NOT NULL,
	"created_by_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_runs_period_no_vacio" CHECK ("app"."payroll_runs"."period" <> ''),
	CONSTRAINT "payroll_runs_coverage_no_vacio" CHECK ("app"."payroll_runs"."coverage" <> ''),
	CONSTRAINT "payroll_runs_status_no_vacio" CHECK ("app"."payroll_runs"."status" <> '')
);
--> statement-breakpoint
ALTER TABLE "app"."payroll_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."payroll_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"year" numeric DEFAULT 2026 NOT NULL,
	"smmlv" numeric NOT NULL,
	"auxilio_transporte" numeric NOT NULL,
	"uvt" numeric NOT NULL,
	"salud_empleado" numeric NOT NULL,
	"salud_empleador" numeric NOT NULL,
	"pension_empleado" numeric NOT NULL,
	"pension_empleador" numeric NOT NULL,
	"ccf" numeric NOT NULL,
	"sena" numeric NOT NULL,
	"icbf" numeric NOT NULL,
	"arl_rates" jsonb NOT NULL,
	"ibc_min_smmlv" numeric NOT NULL,
	"ibc_max_smmlv" numeric NOT NULL,
	"integral_smmlv" numeric NOT NULL,
	"integral_ibc_factor" numeric NOT NULL,
	"exoneracion_smmlv" numeric NOT NULL,
	"aux_transporte_max_smmlv" numeric NOT NULL,
	"fsp_tramos" jsonb NOT NULL,
	"cesantias" numeric NOT NULL,
	"intereses_cesantias" numeric NOT NULL,
	"prima" numeric NOT NULL,
	"vacaciones" numeric NOT NULL,
	"tabla383" jsonb NOT NULL,
	"retencion_umbral_uvt" numeric NOT NULL,
	"dep_max_uvt" numeric NOT NULL,
	"vivienda_max_uvt" numeric NOT NULL,
	"prepagada_max_uvt" numeric NOT NULL,
	"renta_exenta_porc" numeric NOT NULL,
	"renta_exenta_max_uvt_mes" numeric NOT NULL,
	"limite_global_porc" numeric NOT NULL,
	"limite_global_uvt_mes" numeric NOT NULL,
	"recargos" jsonb NOT NULL,
	"jornada_tramos" jsonb,
	"empresa_exonerada_aportes" boolean DEFAULT false NOT NULL,
	"exoneracion_confirmada" boolean DEFAULT false NOT NULL,
	"dias_laborables_semana" numeric DEFAULT 6 NOT NULL,
	"frecuencia_pago" text DEFAULT 'mensual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_settings_dias_laborables_5_o_6" CHECK ("app"."payroll_settings"."dias_laborables_semana" between 5 and 6)
);
--> statement-breakpoint
ALTER TABLE "app"."payroll_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "attendance_edit_requests_business_sede_emp_date_idx" ON "app"."attendance_edit_requests" USING btree ("business_id","sede_id","employee_id","work_date");--> statement-breakpoint
CREATE INDEX "attendance_edit_requests_business_status_created_idx" ON "app"."attendance_edit_requests" USING btree ("business_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_records_business_sede_emp_date_uq" ON "app"."attendance_records" USING btree ("business_id","sede_id","employee_id","work_date");--> statement-breakpoint
CREATE INDEX "attendance_records_business_emp_date_idx" ON "app"."attendance_records" USING btree ("business_id","employee_id","work_date");--> statement-breakpoint
CREATE INDEX "attendance_records_business_sede_date_idx" ON "app"."attendance_records" USING btree ("business_id","sede_id","work_date");--> statement-breakpoint
CREATE INDEX "einvoicing_habilitaciones_business_id_idx" ON "app"."einvoicing_habilitaciones" USING btree ("business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "einvoicing_habilitacion_un_set_por_emisor_y_clase" ON "app"."einvoicing_habilitaciones" USING btree ("business_id","emisor_id","clase");--> statement-breakpoint
CREATE INDEX "electronic_documents_business_id_idx" ON "app"."electronic_documents" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "electronic_documents_business_sede_idx" ON "app"."electronic_documents" USING btree ("business_id","sede_id","created_at");--> statement-breakpoint
CREATE INDEX "electronic_documents_business_sale_idx" ON "app"."electronic_documents" USING btree ("business_id","sale_id");--> statement-breakpoint
CREATE INDEX "electronic_documents_business_nota_venta_idx" ON "app"."electronic_documents" USING btree ("business_id","nota_de_venta");--> statement-breakpoint
CREATE UNIQUE INDEX "electronic_documents_sale_type_uq" ON "app"."electronic_documents" USING btree ("business_id","sale_id","type") WHERE sale_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "electronic_documents_documento_fiscal_por_venta" ON "app"."electronic_documents" USING btree ("business_id","venta_fiscal") WHERE venta_fiscal is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "electronic_documents_origen_nota" ON "app"."electronic_documents" USING btree ("business_id","origen_nota") WHERE origen_nota is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "electronic_documents_consecutivo_unico" ON "app"."electronic_documents" USING btree ("business_id",(emisor ->> 'nitNorm'),coalesce(prefix, ''),"number") WHERE (emisor ->> 'nitNorm') is not null;--> statement-breakpoint
CREATE INDEX "electronic_documents_referencia_idx" ON "app"."electronic_documents" USING btree ("business_id","reference_id","type");--> statement-breakpoint
CREATE INDEX "electronic_documents_reconsulta_cola" ON "app"."electronic_documents" USING btree ("business_id","dian_status","reconsultado_at","enviado_at");--> statement-breakpoint
CREATE INDEX "electronic_documents_contingencia_cola" ON "app"."electronic_documents" USING btree ("business_id",(contingencia ->> 'cerradaAt'),(contingencia ->> 'declaradaAt')) WHERE (contingencia -> 'tipo') is not null;--> statement-breakpoint
CREATE INDEX "electronic_documents_asignaciones_gin" ON "app"."electronic_documents" USING gin ("asignaciones" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "payroll_e_documents_business_id_idx" ON "app"."payroll_e_documents" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "payroll_e_documents_business_sede_periodo_idx" ON "app"."payroll_e_documents" USING btree ("business_id","sede_id","periodo");--> statement-breakpoint
CREATE INDEX "payroll_e_documents_business_raiz_idx" ON "app"."payroll_e_documents" USING btree ("business_id","raiz_id");--> statement-breakpoint
CREATE INDEX "payroll_e_documents_empleado_idx" ON "app"."payroll_e_documents" USING btree ("business_id",(empleado ->> 'employeeId'),"periodo");--> statement-breakpoint
CREATE INDEX "payroll_e_documents_reconsulta_cola" ON "app"."payroll_e_documents" USING btree ("business_id","dian_status","reconsultado_at","enviado_at");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_e_documents_nomina_consecutivo_unico" ON "app"."payroll_e_documents" USING btree ("business_id",(emisor ->> 'nitNorm'),"prefix","number") WHERE (emisor ->> 'nitNorm') is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_e_documents_nomina_102_vigente_unico" ON "app"."payroll_e_documents" USING btree ("business_id",(emisor ->> 'nitNorm'),"periodo",(empleado ->> 'docNumber')) WHERE tipo_xml = '102' and vigente = true;--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_e_documents_nomina_103_un_ajuste_por_predecesor" ON "app"."payroll_e_documents" USING btree ("business_id",(emisor ->> 'nitNorm'),(predecesor ->> 'cune')) WHERE tipo_xml = '103' and ocupa_predecesor = true;--> statement-breakpoint
CREATE INDEX "payroll_habilitaciones_business_id_idx" ON "app"."payroll_habilitaciones" USING btree ("business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "nomina_habilitacion_un_set_por_emisor" ON "app"."payroll_habilitaciones" USING btree ("business_id","emisor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_business_doc_uq" ON "app"."employees" USING btree ("business_id","doc_type","doc_number");--> statement-breakpoint
CREATE INDEX "employees_business_name_idx" ON "app"."employees" USING btree ("business_id","last_name","first_name");--> statement-breakpoint
CREATE INDEX "employees_business_sede_idx" ON "app"."employees" USING btree ("business_id","sede_id");--> statement-breakpoint
CREATE UNIQUE INDEX "positions_business_name_uq" ON "app"."positions" USING btree ("business_id","name");--> statement-breakpoint
CREATE INDEX "payroll_deductions_business_employee_status_idx" ON "app"."payroll_deductions" USING btree ("business_id","employee_id","status");--> statement-breakpoint
CREATE INDEX "payroll_deductions_business_status_date_idx" ON "app"."payroll_deductions" USING btree ("business_id","status","date");--> statement-breakpoint
CREATE INDEX "payroll_deductions_business_run_idx" ON "app"."payroll_deductions" USING btree ("business_id","applied_run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "arrastre_vivo_unico" ON "app"."payroll_deductions" USING btree ("business_id","source","source_id","employee_id") WHERE "app"."payroll_deductions"."source" = 'arrastre' and "app"."payroll_deductions"."source_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "liquidacion_aprobada_por_empleado" ON "app"."payroll_liquidaciones" USING btree ("business_id","employee_id") WHERE "app"."payroll_liquidaciones"."estado" = 'aprobada';--> statement-breakpoint
CREATE INDEX "payroll_liquidaciones_business_retiro_idx" ON "app"."payroll_liquidaciones" USING btree ("business_id","fecha_retiro");--> statement-breakpoint
CREATE INDEX "payroll_novedades_business_employee_estado_inicio_idx" ON "app"."payroll_novedades" USING btree ("business_id","employee_id","estado","fecha_inicio");--> statement-breakpoint
CREATE INDEX "payroll_novedades_business_inicio_idx" ON "app"."payroll_novedades" USING btree ("business_id","fecha_inicio");--> statement-breakpoint
CREATE UNIQUE INDEX "pago_prestacion_vivo_unico" ON "app"."payroll_pagos_prestaciones" USING btree ("business_id","employee_id","tipo","periodo_desde","periodo_hasta") WHERE "app"."payroll_pagos_prestaciones"."estado" = 'registrado';--> statement-breakpoint
CREATE INDEX "payroll_pagos_prestaciones_business_estado_fecha_idx" ON "app"."payroll_pagos_prestaciones" USING btree ("business_id","estado","pago_fecha");--> statement-breakpoint
CREATE UNIQUE INDEX "quincena_viva_unica" ON "app"."payroll_quincena_lineas" USING btree ("business_id","period","employee_id") WHERE "app"."payroll_quincena_lineas"."estado" = 'pagada';--> statement-breakpoint
CREATE INDEX "payroll_quincena_lineas_business_quincena_idx" ON "app"."payroll_quincena_lineas" USING btree ("business_id","quincena_id");--> statement-breakpoint
CREATE INDEX "payroll_quincena_lineas_business_employee_period_idx" ON "app"."payroll_quincena_lineas" USING btree ("business_id","employee_id","period","estado");--> statement-breakpoint
CREATE INDEX "payroll_quincenas_business_period_estado_idx" ON "app"."payroll_quincenas" USING btree ("business_id","period","estado");--> statement-breakpoint
CREATE INDEX "payroll_run_slips_business_run_idx" ON "app"."payroll_run_slips" USING btree ("business_id","run_id");--> statement-breakpoint
CREATE INDEX "payroll_run_slips_business_employee_idx" ON "app"."payroll_run_slips" USING btree ("business_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_periodo_cobertura_sede_uq" ON "app"."payroll_runs" USING btree ("business_id","period","coverage","sede_id") WHERE "app"."payroll_runs"."sede_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_periodo_cobertura_consolidada_uq" ON "app"."payroll_runs" USING btree ("business_id","period","coverage") WHERE "app"."payroll_runs"."sede_id" is null;--> statement-breakpoint
CREATE INDEX "payroll_runs_business_period_created_idx" ON "app"."payroll_runs" USING btree ("business_id","period","created_at");--> statement-breakpoint
CREATE INDEX "payroll_settings_business_idx" ON "app"."payroll_settings" USING btree ("business_id");--> statement-breakpoint
ALTER TABLE "app"."fiscal_emitters" ADD CONSTRAINT "fiscal_emitters_nit_no_vacio" CHECK ("app"."fiscal_emitters"."nit" <> '');--> statement-breakpoint
ALTER TABLE "app"."fiscal_emitters" ADD CONSTRAINT "fiscal_emitters_nit_norm_no_vacio" CHECK ("app"."fiscal_emitters"."nit_norm" <> '');--> statement-breakpoint
CREATE POLICY "attendance_edit_requests_aislamiento" ON "app"."attendance_edit_requests" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "attendance_records_aislamiento" ON "app"."attendance_records" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "einvoicing_habilitaciones_aislamiento" ON "app"."einvoicing_habilitaciones" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "electronic_documents_aislamiento" ON "app"."electronic_documents" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payroll_e_documents_aislamiento" ON "app"."payroll_e_documents" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payroll_habilitaciones_aislamiento" ON "app"."payroll_habilitaciones" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "employees_aislamiento" ON "app"."employees" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "positions_aislamiento" ON "app"."positions" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payroll_deductions_aislamiento" ON "app"."payroll_deductions" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payroll_liquidaciones_aislamiento" ON "app"."payroll_liquidaciones" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payroll_novedades_aislamiento" ON "app"."payroll_novedades" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payroll_pagos_prestaciones_aislamiento" ON "app"."payroll_pagos_prestaciones" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payroll_quincena_lineas_aislamiento" ON "app"."payroll_quincena_lineas" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payroll_quincenas_aislamiento" ON "app"."payroll_quincenas" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payroll_run_slips_aislamiento" ON "app"."payroll_run_slips" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payroll_runs_aislamiento" ON "app"."payroll_runs" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
CREATE POLICY "payroll_settings_aislamiento" ON "app"."payroll_settings" AS PERMISSIVE FOR ALL TO public USING (business_id = (select app.current_business_id())) WITH CHECK (business_id = (select app.current_business_id()));--> statement-breakpoint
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
