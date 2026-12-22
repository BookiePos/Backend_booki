import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  app,
  businessId,
  dinero,
  fecha,
  idPk,
  marcasDeTiempo,
  noVacio,
  politicaEmpresa,
  ref,
} from '../../../../shared/db/base';
import type {
  DocAdquirienteData,
  DocAsignacionData,
  DocCargoData,
  DocContingenciaData,
  DocEmisorData,
  DocLineaData,
  DocResolucionData,
  DocumentoElectronicoData,
} from '../../domain/documento-electronico';
import type { DocumentoNominaData } from '../../domain/documento-nomina';
import type { SetHabilitacion } from '../../domain/habilitacion/set-habilitacion-factura';
import type { SetHabilitacionNe } from '../../domain/nomina/set-habilitacion';

/**
 * Tablas de empresa de la facturación y la nómina electrónica (`biz_<id>` en Mongo).
 *
 * - El emisor fiscal NO vive aquí: es `fiscalEmitters` de `sedes.schema.ts`.
 * - Los consecutivos (`fe:…`, `nc:…`, `nomina:…`) comparten `sales_counters` con
 *   ventas, como en Mongo comparten la colección `counters`.
 *
 * El documento electrónico es una foto fiscal: lo que viaja en el XML firmado
 * (emisor, adquiriente, líneas, cargos, pagos, asignaciones) se escribe una vez y
 * siempre se lee entero, así que va en `jsonb`. Las llaves que se consultan
 * (consecutivo, venta, referencia, estado, colas) son columnas o índices por
 * expresión. `respuestaDian` (con el XML de la DIAN en `applicationResponse`,
 * hasta ~1 MB) también es `jsonb`: los listados lo traen sin esa llave.
 *
 * `seq` (identidad) desempata los órdenes por fecha y reproduce el orden natural
 * de Mongo; nunca sale en el objeto devuelto.
 */

/** Documentos electrónicos (factura, POS, notas): `electronic_documents`. */
export const electronicDocuments = app
  .table(
    'electronic_documents',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      type: text('type').$type<DocumentoElectronicoData['type']>().notNull(),
      saleId: ref('sale_id'),
      sedeId: ref('sede_id').notNull(),
      prefix: text('prefix'),
      number: bigint('number', { mode: 'number' }).notNull(),
      fullNumber: text('full_number').notNull(),
      issueDate: text('issue_date').notNull(),
      issueTime: text('issue_time').notNull(),
      emisor: jsonb('emisor').$type<DocEmisorData>(),
      adquiriente: jsonb('adquiriente').$type<DocAdquirienteData>(),
      lines: jsonb('lines').$type<DocLineaData[]>().notNull().default(sql`'[]'::jsonb`),
      taxableBase: dinero('taxable_base').notNull().default(0),
      ivaTotal: dinero('iva_total').notNull().default(0),
      taxExclusiveAmount: dinero('tax_exclusive_amount'),
      incTotal: dinero('inc_total'),
      icaTotal: dinero('ica_total'),
      bagTaxTotal: dinero('bag_tax_total'),
      taxInclusiveAmount: dinero('tax_inclusive_amount'),
      charges: jsonb('charges').$type<DocCargoData[]>(),
      chargeTotal: dinero('charge_total'),
      payableAmount: dinero('payable_amount'),
      tipoAmbiente: text('tipo_ambiente'),
      aviso: text('aviso'),
      discountTotal: dinero('discount_total').notNull().default(0),
      total: dinero('total').notNull(),
      formaPago: text('forma_pago').notNull().default('1'),
      medioPago: text('medio_pago'),
      resolution: jsonb('resolution').$type<DocResolucionData>(),
      /** Llave de exclusión POS/FEV (D1): el `saleId` en los documentos fiscales vigentes. */
      ventaFiscal: ref('venta_fiscal'),
      cajaVenta: jsonb('caja_venta').$type<DocumentoElectronicoData['cajaVenta']>(),
      fabricante: jsonb('fabricante').$type<DocumentoElectronicoData['fabricante']>(),
      pagos: jsonb('pagos').$type<DocumentoElectronicoData['pagos']>(),
      reason: text('reason'),
      referenceNumber: text('reference_number'),
      referenceCufe: text('reference_cufe'),
      referenceId: ref('reference_id'),
      discrepancyCode: text('discrepancy_code'),
      referenceIssueDate: text('reference_issue_date'),
      referenceScheme: text('reference_scheme'),
      referenceType: text('reference_type'),
      origenNota: text('origen_nota'),
      notaDeVenta: ref('nota_de_venta'),
      period: jsonb('period').$type<{ desde: string; hasta: string }>(),
      /** Se consulta por contención (`notasCreditoVivasDe`): índice GIN. */
      asignaciones: jsonb('asignaciones').$type<DocAsignacionData[]>(),
      candadoNotas: jsonb('candado_notas').$type<{ token: string; hasta: Date }>(),
      cufe: text('cufe'),
      qrUrl: text('qr_url'),
      signature: text('signature'),
      dianStatus: text('dian_status').$type<DocumentoElectronicoData['dianStatus']>().notNull().default('draft'),
      technicalProvider: text('technical_provider'),
      xmlUrl: text('xml_url'),
      trackId: text('track_id'),
      zipKey: text('zip_key'),
      respuestaDian: jsonb('respuesta_dian').$type<Record<string, unknown>>(),
      xmlPath: text('xml_path'),
      pdfPath: text('pdf_path'),
      attachedPath: text('attached_path'),
      entregaDian: jsonb('entrega_dian').$type<Record<string, unknown>>(),
      correoEntrega: jsonb('correo_entrega').$type<Record<string, unknown>>(),
      entregaContingencia: jsonb('entrega_contingencia').$type<Record<string, unknown>>(),
      rechazoMotivo: text('rechazo_motivo'),
      // `$inc` sobre estos dos: sin check (la guía: `$inc` no valida `min`).
      intentos: integer('intentos').default(0),
      enviosConRespuesta: integer('envios_con_respuesta').default(0),
      enviadoAt: fecha('enviado_at'),
      reconsultadoAt: fecha('reconsultado_at'),
      bloqueoTransmision: text('bloqueo_transmision'),
      ultimoIntentoSinRed: jsonb('ultimo_intento_sin_red').$type<Record<string, unknown>>(),
      bloqueoHasta: fecha('bloqueo_hasta'),
      contingencia: jsonb('contingencia').$type<DocContingenciaData>(),
      createdByEmail: text('created_by_email').notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('electronic_documents_business_id_idx').on(t.businessId),
      index('electronic_documents_business_sede_idx').on(t.businessId, t.sedeId, t.createdAt),
      index('electronic_documents_business_sale_idx').on(t.businessId, t.saleId),
      index('electronic_documents_business_nota_venta_idx').on(t.businessId, t.notaDeVenta),
      // Un solo documento por venta y tipo (`saleId_1_type_1`, parcial a los que tienen venta).
      uniqueIndex('electronic_documents_sale_type_uq')
        .on(t.businessId, t.saleId, t.type)
        .where(sql`sale_id is not null`),
      // Exclusión POS/FEV (`documento_fiscal_por_venta`).
      uniqueIndex('electronic_documents_documento_fiscal_por_venta')
        .on(t.businessId, t.ventaFiscal)
        .where(sql`venta_fiscal is not null`),
      // Una nota por operación (`origen_nota`).
      uniqueIndex('electronic_documents_origen_nota').on(t.businessId, t.origenNota).where(sql`origen_nota is not null`),
      // Consecutivo único por (emisor, prefijo, número) (`consecutivo_unico`, ver
      // `domain/consecutivo-unico.ts`). El prefijo nulo cuenta como un valor (en Mongo
      // dos `null` chocan en un índice único; en Postgres no, de ahí el `coalesce`).
      uniqueIndex('electronic_documents_consecutivo_unico')
        .on(t.businessId, sql`(emisor ->> 'nitNorm')`, sql`coalesce(prefix, '')`, t.number)
        .where(sql`(emisor ->> 'nitNorm') is not null`),
      index('electronic_documents_referencia_idx').on(t.businessId, t.referenceId, t.type),
      index('electronic_documents_reconsulta_cola').on(t.businessId, t.dianStatus, t.reconsultadoAt, t.enviadoAt),
      index('electronic_documents_contingencia_cola')
        .on(t.businessId, sql`(contingencia ->> 'cerradaAt')`, sql`(contingencia ->> 'declaradaAt')`)
        .where(sql`(contingencia -> 'tipo') is not null`),
      index('electronic_documents_asignaciones_gin').using('gin', t.asignaciones.op('jsonb_path_ops')),
      noVacio('electronic_documents', t.type),
      noVacio('electronic_documents', t.sedeId),
      noVacio('electronic_documents', t.fullNumber),
      noVacio('electronic_documents', t.issueDate),
      noVacio('electronic_documents', t.issueTime),
      noVacio('electronic_documents', t.createdByEmail),
      // `min: 0` de Mongoose en los importes (el documento se escribe completo).
      check(
        'electronic_documents_importes_no_negativos',
        sql`${t.taxableBase} >= 0 and ${t.ivaTotal} >= 0 and ${t.discountTotal} >= 0 and ${t.total} >= 0
          and (${t.taxExclusiveAmount} is null or ${t.taxExclusiveAmount} >= 0)
          and (${t.incTotal} is null or ${t.incTotal} >= 0)
          and (${t.icaTotal} is null or ${t.icaTotal} >= 0)
          and (${t.bagTaxTotal} is null or ${t.bagTaxTotal} >= 0)
          and (${t.taxInclusiveAmount} is null or ${t.taxInclusiveAmount} >= 0)
          and (${t.chargeTotal} is null or ${t.chargeTotal} >= 0)
          and (${t.payableAmount} is null or ${t.payableAmount} >= 0)`,
      ),
      politicaEmpresa('electronic_documents'),
    ],
  )
  .enableRLS();

/**
 * Documentos de nómina electrónica (102/103): `payroll_e_documents`. Emisor,
 * empleado y predecesor son subdocumentos pequeños que siempre se leen enteros
 * (`jsonb`); sus llaves (`nitNorm`, `docNumber`, `cune`, `employeeId`) se
 * consultan con índices por expresión.
 */
export const payrollEDocuments = app
  .table(
    'payroll_e_documents',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      sedeId: ref('sede_id').notNull(),
      emisor: jsonb('emisor').$type<DocumentoNominaData['emisor']>().notNull(),
      empleado: jsonb('empleado').$type<DocumentoNominaData['empleado']>().notNull(),
      periodo: text('periodo').notNull(),
      tipoXml: text('tipo_xml').$type<'102' | '103'>().notNull(),
      tipoNota: integer('tipo_nota').$type<1 | 2>(),
      prefix: text('prefix').notNull(),
      number: bigint('number', { mode: 'number' }).notNull(),
      fullNumber: text('full_number').notNull(),
      issueDate: text('issue_date').notNull(),
      issueTime: text('issue_time').notNull(),
      tipoAmbiente: text('tipo_ambiente').$type<'1' | '2'>().notNull(),
      cune: text('cune').notNull(),
      totales: jsonb('totales').$type<DocumentoNominaData['totales']>(),
      predecesor: jsonb('predecesor').$type<DocumentoNominaData['predecesor']>(),
      vigente: boolean('vigente').notNull().default(true),
      raizId: ref('raiz_id'),
      superado: boolean('superado'),
      pendienteCierrePredecesor: boolean('pendiente_cierre_predecesor'),
      ocupaPredecesor: boolean('ocupa_predecesor'),
      dianStatus: text('dian_status').$type<DocumentoNominaData['dianStatus']>().notNull().default('draft'),
      xmlPath: text('xml_path'),
      trackId: text('track_id'),
      zipKey: text('zip_key'),
      respuestaDian: jsonb('respuesta_dian').$type<Record<string, unknown>>(),
      rechazoMotivo: text('rechazo_motivo'),
      intentos: integer('intentos').default(0),
      enviadoAt: fecha('enviado_at'),
      reconsultadoAt: fecha('reconsultado_at'),
      bloqueoTransmision: text('bloqueo_transmision'),
      bloqueoHasta: fecha('bloqueo_hasta'),
      ultimoIntentoSinRed: jsonb('ultimo_intento_sin_red').$type<Record<string, unknown>>(),
      createdByEmail: text('created_by_email').notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('payroll_e_documents_business_id_idx').on(t.businessId),
      index('payroll_e_documents_business_sede_periodo_idx').on(t.businessId, t.sedeId, t.periodo),
      index('payroll_e_documents_business_raiz_idx').on(t.businessId, t.raizId),
      index('payroll_e_documents_empleado_idx').on(t.businessId, sql`(empleado ->> 'employeeId')`, t.periodo),
      index('payroll_e_documents_reconsulta_cola').on(t.businessId, t.dianStatus, t.reconsultadoAt, t.enviadoAt),
      // `nomina_consecutivo_unico`: nunca se repite (empleador, prefijo, número).
      uniqueIndex('payroll_e_documents_nomina_consecutivo_unico')
        .on(t.businessId, sql`(emisor ->> 'nitNorm')`, t.prefix, t.number)
        .where(sql`(emisor ->> 'nitNorm') is not null`),
      // `nomina_102_vigente_unico`: un 102 vigente por (empleador, mes, trabajador).
      uniqueIndex('payroll_e_documents_nomina_102_vigente_unico')
        .on(t.businessId, sql`(emisor ->> 'nitNorm')`, t.periodo, sql`(empleado ->> 'docNumber')`)
        .where(sql`tipo_xml = '102' and vigente = true`),
      // `nomina_103_un_ajuste_por_predecesor`: un solo 103 no rechazado por predecesor.
      uniqueIndex('payroll_e_documents_nomina_103_un_ajuste_por_predecesor')
        .on(t.businessId, sql`(emisor ->> 'nitNorm')`, sql`(predecesor ->> 'cune')`)
        .where(sql`tipo_xml = '103' and ocupa_predecesor = true`),
      noVacio('payroll_e_documents', t.sedeId),
      noVacio('payroll_e_documents', t.periodo),
      noVacio('payroll_e_documents', t.tipoXml),
      noVacio('payroll_e_documents', t.prefix),
      noVacio('payroll_e_documents', t.fullNumber),
      noVacio('payroll_e_documents', t.issueDate),
      noVacio('payroll_e_documents', t.issueTime),
      noVacio('payroll_e_documents', t.tipoAmbiente),
      noVacio('payroll_e_documents', t.cune),
      noVacio('payroll_e_documents', t.createdByEmail),
      // `min: 1` del consecutivo (documento completo al crear).
      check('payroll_e_documents_number_positivo', sql`${t.number} >= 1`),
      politicaEmpresa('payroll_e_documents'),
    ],
  )
  .enableRLS();

/** Set de habilitación de factura (`fe`) o POS (`pos`) de un emisor: `einvoicing_habilitaciones`. */
export const einvoicingHabilitaciones = app
  .table(
    'einvoicing_habilitaciones',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      emisorId: ref('emisor_id').notNull(),
      sedeId: ref('sede_id').notNull(),
      clase: text('clase').notNull(),
      /** El set entero (documentos, estados, trackIds); sin XML ni secretos. */
      conjunto: jsonb('conjunto').$type<SetHabilitacion>().notNull(),
      bloqueo: text('bloqueo'),
      bloqueoHasta: fecha('bloqueo_hasta'),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('einvoicing_habilitaciones_business_id_idx').on(t.businessId),
      uniqueIndex('einvoicing_habilitacion_un_set_por_emisor_y_clase').on(t.businessId, t.emisorId, t.clase),
      noVacio('einvoicing_habilitaciones', t.emisorId),
      noVacio('einvoicing_habilitaciones', t.sedeId),
      noVacio('einvoicing_habilitaciones', t.clase),
      politicaEmpresa('einvoicing_habilitaciones'),
    ],
  )
  .enableRLS();

/** Set de habilitación de la nómina electrónica de un emisor: `payroll_habilitaciones`. */
export const payrollHabilitaciones = app
  .table(
    'payroll_habilitaciones',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      emisorId: ref('emisor_id').notNull(),
      sedeId: ref('sede_id').notNull(),
      conjunto: jsonb('conjunto').$type<SetHabilitacionNe>().notNull(),
      bloqueo: text('bloqueo'),
      bloqueoHasta: fecha('bloqueo_hasta'),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('payroll_habilitaciones_business_id_idx').on(t.businessId),
      uniqueIndex('nomina_habilitacion_un_set_por_emisor').on(t.businessId, t.emisorId),
      noVacio('payroll_habilitaciones', t.emisorId),
      noVacio('payroll_habilitaciones', t.sedeId),
      politicaEmpresa('payroll_habilitaciones'),
    ],
  )
  .enableRLS();
