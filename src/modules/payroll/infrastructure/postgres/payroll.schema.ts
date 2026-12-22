import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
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
import type { LiquidacionBreakdown } from '../../domain/liquidacion-calc';
import type { TipoNovedad } from '../../domain/novedades-calc';
import type { DeductionSource, DeductionStatus, LiquidacionEstado } from '../../domain/nomina.constants';
import type { DeduccionDetalle } from '../../domain/nomina';
import type { DestinoCesantias, EstadoPagoPrestacion, TipoPrestacion } from '../../domain/pago-prestacion';
import type { PayrollBreakdown } from '../../domain/payroll-calc';
import type {
  ArlRates,
  FspTramo,
  JornadaTramo,
  RecargoFactores,
  RetTramo,
} from '../../domain/payroll.constants';

/**
 * Tablas de empresa de nómina (`biz_<id>` en Mongo). Las propiedades TS llevan el
 * nombre exacto del campo Mongo. `seq` (identity) desempata los listados por fecha.
 * Nómina es dinero y obligación legal: ningún cálculo cambia, solo dónde se guarda.
 *
 * Decisiones de forma:
 *  - Colillas de una corrida (`slips`) → tabla HIJA `payroll_run_slips` con su
 *    `business_id`: se buscan y se filtran por empleado («¿hay una corrida cerrada
 *    con este empleado?», «las colillas de este empleado»).
 *  - Dentro de la colilla, `breakdown` (desglose del cálculo), el detalle de otras
 *    deducciones y las alertas van en jsonb: siempre se leen enteros con su colilla
 *    y nadie los suma ni filtra por SQL (se suman en JS, donde se calculan hoy).
 *  - Líneas de una quincena (`lineas`) → tabla HIJA `payroll_quincena_lineas`: el
 *    índice único «una quincena pagada por (mes, trabajador)» era multikey en Mongo
 *    y exige una fila por trabajador. Lleva `period` y `estado` copiados del padre.
 *  - `breakdown` de la liquidación y las tablas de parámetros (arlRates, tabla383…)
 *    → jsonb: objetos que se leen y escriben enteros.
 *  - Subdocumentos `pago {medio, fecha}` y los totales de la corrida → columnas planas.
 */

/** `payroll_settings`: parámetros vigentes (singleton por empresa). */
export const payrollSettings = app
  .table(
    'payroll_settings',
    {
      id: idPk(),
      businessId: businessId(),
      year: dinero('year').notNull().default(2026),
      smmlv: dinero('smmlv').notNull(),
      auxilioTransporte: dinero('auxilio_transporte').notNull(),
      uvt: dinero('uvt').notNull(),
      saludEmpleado: dinero('salud_empleado').notNull(),
      saludEmpleador: dinero('salud_empleador').notNull(),
      pensionEmpleado: dinero('pension_empleado').notNull(),
      pensionEmpleador: dinero('pension_empleador').notNull(),
      ccf: dinero('ccf').notNull(),
      sena: dinero('sena').notNull(),
      icbf: dinero('icbf').notNull(),
      arlRates: jsonb('arl_rates').$type<ArlRates>().notNull(),
      ibcMinSmmlv: dinero('ibc_min_smmlv').notNull(),
      ibcMaxSmmlv: dinero('ibc_max_smmlv').notNull(),
      integralSmmlv: dinero('integral_smmlv').notNull(),
      integralIbcFactor: dinero('integral_ibc_factor').notNull(),
      exoneracionSmmlv: dinero('exoneracion_smmlv').notNull(),
      auxTransporteMaxSmmlv: dinero('aux_transporte_max_smmlv').notNull(),
      fspTramos: jsonb('fsp_tramos').$type<FspTramo[]>().notNull(),
      cesantias: dinero('cesantias').notNull(),
      interesesCesantias: dinero('intereses_cesantias').notNull(),
      prima: dinero('prima').notNull(),
      vacaciones: dinero('vacaciones').notNull(),
      tabla383: jsonb('tabla383').$type<RetTramo[]>().notNull(),
      retencionUmbralUvt: dinero('retencion_umbral_uvt').notNull(),
      depMaxUvt: dinero('dep_max_uvt').notNull(),
      viviendaMaxUvt: dinero('vivienda_max_uvt').notNull(),
      prepagadaMaxUvt: dinero('prepagada_max_uvt').notNull(),
      rentaExentaPorc: dinero('renta_exenta_porc').notNull(),
      rentaExentaMaxUvtMes: dinero('renta_exenta_max_uvt_mes').notNull(),
      limiteGlobalPorc: dinero('limite_global_porc').notNull(),
      limiteGlobalUvtMes: dinero('limite_global_uvt_mes').notNull(),
      recargos: jsonb('recargos').$type<RecargoFactores>().notNull(),
      jornadaTramos: jsonb('jornada_tramos').$type<JornadaTramo[]>(),
      empresaExoneradaAportes: boolean('empresa_exonerada_aportes').notNull().default(false),
      exoneracionConfirmada: boolean('exoneracion_confirmada').notNull().default(false),
      diasLaborablesSemana: dinero('dias_laborables_semana').notNull().default(6),
      frecuenciaPago: text('frecuencia_pago').$type<'mensual' | 'quincenal'>().notNull().default('mensual'),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('payroll_settings_business_idx').on(t.businessId),
      check('payroll_settings_dias_laborables_5_o_6', sql`${t.diasLaborablesSemana} between 5 and 6`),
      politicaEmpresa('payroll_settings'),
    ],
  )
  .enableRLS();

/** `payroll_runs`: corridas de nómina. Una por (periodo, cobertura, sede); `sede_id` nulo = consolidada. */
export const payrollRuns = app
  .table(
    'payroll_runs',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      period: text('period').notNull(),
      label: text('label'),
      sedeId: ref('sede_id'),
      coverage: text('coverage').notNull().default('all'),
      status: text('status').notNull().default('borrador'),
      closedAt: fecha('closed_at'),
      pagoMedio: text('pago_medio'),
      pagoFecha: text('pago_fecha'),
      pagoDeclaradoPor: text('pago_declarado_por'),
      pagoDeclaradoEn: fecha('pago_declarado_en'),
      totalsDevengado: dinero('totals_devengado').notNull().default(0),
      totalsDeducciones: dinero('totals_deducciones').notNull().default(0),
      totalsNeto: dinero('totals_neto').notNull().default(0),
      totalsAportes: dinero('totals_aportes').notNull().default(0),
      totalsProvisiones: dinero('totals_provisiones').notNull().default(0),
      totalsCosto: dinero('totals_costo').notNull().default(0),
      createdByEmail: text('created_by_email'),
      ...marcasDeTiempo(),
    },
    (t) => [
      // Mongo trataba `null` como un valor más en el índice único: dos índices parciales lo reproducen.
      uniqueIndex('payroll_runs_periodo_cobertura_sede_uq')
        .on(t.businessId, t.period, t.coverage, t.sedeId)
        .where(sql`${t.sedeId} is not null`),
      uniqueIndex('payroll_runs_periodo_cobertura_consolidada_uq')
        .on(t.businessId, t.period, t.coverage)
        .where(sql`${t.sedeId} is null`),
      index('payroll_runs_business_period_created_idx').on(t.businessId, t.period, t.createdAt),
      noVacio('payroll_runs', t.period),
      noVacio('payroll_runs', t.coverage),
      noVacio('payroll_runs', t.status),
      politicaEmpresa('payroll_runs'),
    ],
  )
  .enableRLS();

/** `payroll_run_slips`: colillas de cada corrida (hija de `payroll_runs`), en el orden en que se calcularon (`seq`). */
export const payrollRunSlips = app
  .table(
    'payroll_run_slips',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      runId: ref('run_id').notNull(),
      employeeId: text('employee_id').notNull(),
      employeeName: text('employee_name').notNull(),
      docNumber: text('doc_number'),
      positionName: text('position_name'),
      sedeId: ref('sede_id'),
      salarioBase: dinero('salario_base').notNull(),
      salaryType: text('salary_type').notNull(),
      arlRiskLevel: text('arl_risk_level'),
      diasTrabajados: dinero('dias_trabajados').notNull(),
      breakdown: jsonb('breakdown').$type<PayrollBreakdown>().notNull(),
      otrasDeduccionesDetalle: jsonb('otras_deducciones_detalle').$type<DeduccionDetalle[]>().notNull().default([]),
      pagadoQuincena: dinero('pagado_quincena').default(0),
      totalDevengado: dinero('total_devengado').notNull(),
      totalDeducciones: dinero('total_deducciones').notNull(),
      netoPagar: dinero('neto_pagar').notNull(),
      costoEmpleador: dinero('costo_empleador').notNull(),
      alertas: jsonb('alertas').$type<string[]>().default([]),
    },
    (t) => [
      index('payroll_run_slips_business_run_idx').on(t.businessId, t.runId),
      index('payroll_run_slips_business_employee_idx').on(t.businessId, t.employeeId),
      noVacio('payroll_run_slips', t.employeeId),
      noVacio('payroll_run_slips', t.employeeName),
      noVacio('payroll_run_slips', t.salaryType),
      politicaEmpresa('payroll_run_slips'),
    ],
  )
  .enableRLS();

/** `payroll_deductions`: deducciones y arrastres de empleados. */
export const payrollDeductions = app
  .table(
    'payroll_deductions',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      employeeId: text('employee_id').notNull(),
      employeeName: text('employee_name').notNull(),
      docNumber: text('doc_number'),
      sedeId: ref('sede_id'),
      concept: text('concept').notNull(),
      amount: dinero('amount').notNull(),
      date: text('date').notNull(),
      status: text('status').$type<DeductionStatus>().notNull().default('pending'),
      source: text('source').$type<DeductionSource>().notNull().default('manual'),
      sourceId: text('source_id'),
      sourceIdAnulado: text('source_id_anulado'),
      note: text('note'),
      createdByEmail: text('created_by_email'),
      approvedByEmail: text('approved_by_email'),
      appliedRunId: ref('applied_run_id'),
      appliedPeriod: text('applied_period'),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('payroll_deductions_business_employee_status_idx').on(t.businessId, t.employeeId, t.status),
      index('payroll_deductions_business_status_date_idx').on(t.businessId, t.status, t.date),
      index('payroll_deductions_business_run_idx').on(t.businessId, t.appliedRunId),
      // Un solo arrastre VIVO por (corrida de origen, empleado); al anularlo `source_id` pasa a `source_id_anulado`.
      uniqueIndex('arrastre_vivo_unico')
        .on(t.businessId, t.source, t.sourceId, t.employeeId)
        .where(sql`${t.source} = 'arrastre' and ${t.sourceId} is not null`),
      check('payroll_deductions_amount_no_negativo', sql`${t.amount} >= 0`),
      noVacio('payroll_deductions', t.employeeId),
      noVacio('payroll_deductions', t.employeeName),
      noVacio('payroll_deductions', t.concept),
      noVacio('payroll_deductions', t.date),
      politicaEmpresa('payroll_deductions'),
    ],
  )
  .enableRLS();

/** `payroll_novedades`: vacaciones, incapacidades y licencias. */
export const payrollNovedades = app
  .table(
    'payroll_novedades',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      employeeId: text('employee_id').notNull(),
      employeeName: text('employee_name'),
      sedeId: ref('sede_id'),
      tipo: text('tipo').$type<TipoNovedad>().notNull(),
      fechaInicio: text('fecha_inicio').notNull(),
      fechaFin: text('fecha_fin').notNull(),
      diasPreviosProrroga: dinero('dias_previos_prorroga'),
      diasHabiles: dinero('dias_habiles'),
      salarioPromedio: dinero('salario_promedio'),
      observacion: text('observacion'),
      estado: text('estado').$type<'activa' | 'anulada'>().notNull().default('activa'),
      creadaPor: text('creada_por'),
      anuladaPor: text('anulada_por'),
      anuladaEn: fecha('anulada_en'),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('payroll_novedades_business_employee_estado_inicio_idx').on(
        t.businessId,
        t.employeeId,
        t.estado,
        t.fechaInicio,
      ),
      index('payroll_novedades_business_inicio_idx').on(t.businessId, t.fechaInicio),
      noVacio('payroll_novedades', t.employeeId),
      noVacio('payroll_novedades', t.fechaInicio),
      noVacio('payroll_novedades', t.fechaFin),
      politicaEmpresa('payroll_novedades'),
    ],
  )
  .enableRLS();

/** `payroll_liquidaciones`: liquidaciones de retiro. Una sola aprobada por empleado. */
export const payrollLiquidaciones = app
  .table(
    'payroll_liquidaciones',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      employeeId: text('employee_id').notNull(),
      employeeName: text('employee_name'),
      sedeId: ref('sede_id'),
      fechaInicio: text('fecha_inicio').notNull(),
      fechaRetiro: text('fecha_retiro').notNull(),
      motivo: text('motivo').notNull(),
      contractType: text('contract_type'),
      salarioBase: dinero('salario_base').notNull(),
      salaryType: text('salary_type').notNull().default('ordinario'),
      breakdown: jsonb('breakdown').$type<LiquidacionBreakdown>().notNull(),
      estado: text('estado').$type<LiquidacionEstado>().notNull().default('borrador'),
      pagoMedio: text('pago_medio'),
      pagoFecha: text('pago_fecha'),
      creadaPor: text('creada_por'),
      aprobadaPor: text('aprobada_por'),
      aprobadaEn: fecha('aprobada_en'),
      anuladaPor: text('anulada_por'),
      anuladaEn: fecha('anulada_en'),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('liquidacion_aprobada_por_empleado')
        .on(t.businessId, t.employeeId)
        .where(sql`${t.estado} = 'aprobada'`),
      index('payroll_liquidaciones_business_retiro_idx').on(t.businessId, t.fechaRetiro),
      noVacio('payroll_liquidaciones', t.employeeId),
      noVacio('payroll_liquidaciones', t.fechaInicio),
      noVacio('payroll_liquidaciones', t.fechaRetiro),
      noVacio('payroll_liquidaciones', t.motivo),
      noVacio('payroll_liquidaciones', t.salaryType),
      politicaEmpresa('payroll_liquidaciones'),
    ],
  )
  .enableRLS();

/** `payroll_pagos_prestaciones`: pagos de prima, cesantías e intereses. Un solo pago vivo por (trabajador, prestación, tramo). */
export const payrollPagosPrestaciones = app
  .table(
    'payroll_pagos_prestaciones',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      employeeId: text('employee_id').notNull(),
      employeeName: text('employee_name'),
      sedeId: ref('sede_id'),
      tipo: text('tipo').$type<TipoPrestacion>().notNull(),
      monto: dinero('monto').notNull(),
      retencionFuente: dinero('retencion_fuente').notNull().default(0),
      periodoDesde: text('periodo_desde').notNull(),
      periodoHasta: text('periodo_hasta').notNull(),
      dias: dinero('dias').notNull(),
      pagoMedio: text('pago_medio').notNull(),
      pagoFecha: text('pago_fecha').notNull(),
      destino: text('destino').$type<DestinoCesantias>(),
      fondo: text('fondo'),
      observacion: text('observacion'),
      estado: text('estado').$type<EstadoPagoPrestacion>().notNull().default('registrado'),
      registradoPor: text('registrado_por'),
      anuladoPor: text('anulado_por'),
      anuladoEn: fecha('anulado_en'),
      motivoAnulacion: text('motivo_anulacion'),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('pago_prestacion_vivo_unico')
        .on(t.businessId, t.employeeId, t.tipo, t.periodoDesde, t.periodoHasta)
        .where(sql`${t.estado} = 'registrado'`),
      index('payroll_pagos_prestaciones_business_estado_fecha_idx').on(t.businessId, t.estado, t.pagoFecha),
      noVacio('payroll_pagos_prestaciones', t.employeeId),
      noVacio('payroll_pagos_prestaciones', t.periodoDesde),
      noVacio('payroll_pagos_prestaciones', t.periodoHasta),
      noVacio('payroll_pagos_prestaciones', t.pagoMedio),
      noVacio('payroll_pagos_prestaciones', t.pagoFecha),
      politicaEmpresa('payroll_pagos_prestaciones'),
    ],
  )
  .enableRLS();

/** `payroll_quincenas`: pagos de la primera quincena. `sede_id` nulo = toda la empresa. */
export const payrollQuincenas = app
  .table(
    'payroll_quincenas',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      period: text('period').notNull(),
      coverage: text('coverage').notNull().default('all'),
      sedeId: ref('sede_id'),
      estado: text('estado').$type<'pagada' | 'anulada'>().notNull().default('pagada'),
      pagoMedio: text('pago_medio').notNull(),
      pagoFecha: text('pago_fecha').notNull(),
      total: dinero('total').notNull(),
      registradaPor: text('registrada_por'),
      anuladaPor: text('anulada_por'),
      anuladaEn: fecha('anulada_en'),
      motivoAnulacion: text('motivo_anulacion'),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('payroll_quincenas_business_period_estado_idx').on(t.businessId, t.period, t.estado),
      noVacio('payroll_quincenas', t.period),
      noVacio('payroll_quincenas', t.coverage),
      noVacio('payroll_quincenas', t.pagoMedio),
      noVacio('payroll_quincenas', t.pagoFecha),
      politicaEmpresa('payroll_quincenas'),
    ],
  )
  .enableRLS();

/**
 * `payroll_quincena_lineas`: una fila por trabajador pagado (hija de `payroll_quincenas`).
 * `period` y `estado` se copian del padre para el índice único parcial «una quincena
 * pagada por (mes, trabajador)»; el repositorio los mantiene al anular y restaurar.
 */
export const payrollQuincenaLineas = app
  .table(
    'payroll_quincena_lineas',
    {
      id: idPk(),
      businessId: businessId(),
      seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
      quincenaId: ref('quincena_id').notNull(),
      period: text('period').notNull(),
      estado: text('estado').$type<'pagada' | 'anulada'>().notNull(),
      employeeId: text('employee_id').notNull(),
      employeeName: text('employee_name'),
      sedeId: ref('sede_id'),
      dias: dinero('dias').notNull(),
      sueldo: dinero('sueldo').notNull(),
      auxilioTransporte: dinero('auxilio_transporte').notNull().default(0),
      recargos: dinero('recargos').notNull().default(0),
      horasExtra: dinero('horas_extra').notNull().default(0),
      salud: dinero('salud').notNull().default(0),
      pension: dinero('pension').notNull().default(0),
      fsp: dinero('fsp').notNull().default(0),
      neto: dinero('neto').notNull(),
    },
    (t) => [
      uniqueIndex('quincena_viva_unica')
        .on(t.businessId, t.period, t.employeeId)
        .where(sql`${t.estado} = 'pagada'`),
      index('payroll_quincena_lineas_business_quincena_idx').on(t.businessId, t.quincenaId),
      index('payroll_quincena_lineas_business_employee_period_idx').on(t.businessId, t.employeeId, t.period, t.estado),
      noVacio('payroll_quincena_lineas', t.employeeId),
      politicaEmpresa('payroll_quincena_lineas'),
    ],
  )
  .enableRLS();
