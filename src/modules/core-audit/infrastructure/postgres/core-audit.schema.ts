import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgPolicy, text } from 'drizzle-orm/pg-core';
import { app, businessId, deLaEmpresaActual, fecha, idPk, noVacio, ref } from '../../../../shared/db/base';

/**
 * Registro de auditoría (`core_audit_logs` en Mongo): quién, qué, cuándo, desde
 * dónde. De SOLO AGREGAR.
 *
 * En Mongo la inmutabilidad es por construcción (el repositorio no expone
 * editar ni borrar). Aquí además la base la hace cumplir: en lugar de la
 * política `for all` de `politicaEmpresa`, la tabla solo tiene políticas de
 * `select` e `insert`, y con RLS forzada `booki_app` no puede hacer `update` ni
 * `delete` sobre ninguna fila (no hay política que se lo permita).
 */
export const coreAuditLogs = app
  .table(
    'core_audit_logs',
    {
      id: idPk(),
      businessId: businessId(),
      userId: ref('user_id'),
      userEmail: text('user_email'),
      userName: text('user_name'),
      role: text('role'),
      /** Verbo HTTP: POST/PATCH/PUT/DELETE. */
      method: text('method').notNull(),
      /** Ruta afectada (recurso). */
      path: text('path').notNull(),
      /** Primer segmento de la ruta = módulo. */
      module: text('module'),
      statusCode: integer('status_code'),
      success: boolean('success').notNull().default(true),
      ip: text('ip'),
      durationMs: integer('duration_ms'),
      error: text('error'),
      /** Evento de negocio explícito (p. ej. 'einvoicing.certificado.reemplazado'). */
      action: text('action'),
      /** Datos del evento: solo texto y nunca secretos. */
      detail: jsonb('detail').$type<Record<string, string>>(),
      /** `createdAt` renombrado (`timestamps: { createdAt: 'at', updatedAt: false }`). */
      at: fecha('at').notNull().defaultNow(),
    },
    (t) => [
      index('core_audit_logs_business_id_idx').on(t.businessId),
      index('core_audit_logs_business_at_idx').on(t.businessId, sql`${t.at} desc`),
      index('core_audit_logs_business_module_at_idx').on(t.businessId, t.module, sql`${t.at} desc`),
      index('core_audit_logs_business_user_email_idx').on(t.businessId, t.userEmail),
      index('core_audit_logs_business_action_idx').on(t.businessId, t.action),
      noVacio('core_audit_logs', t.method),
      noVacio('core_audit_logs', t.path),
      pgPolicy('core_audit_logs_lectura', { as: 'permissive', for: 'select', using: deLaEmpresaActual }),
      pgPolicy('core_audit_logs_insercion', { as: 'permissive', for: 'insert', withCheck: deLaEmpresaActual }),
    ],
  )
  .enableRLS();
