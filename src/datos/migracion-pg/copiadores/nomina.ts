import { sql } from 'drizzle-orm';
import {
  payrollDeductions,
  payrollLiquidaciones,
  payrollNovedades,
  payrollPagosPrestaciones,
  payrollQuincenaLineas as LQ,
  payrollQuincenas as Q,
  payrollRunSlips as S,
  payrollRuns as R,
  payrollSettings,
} from '../../../modules/payroll/infrastructure/postgres/payroll.schema';
import { directo } from '../definir';
import { filaDirecta, idDeterminista } from '../mapeo';
import { sumaMongoContraPg } from './apoyo';
import type { ContextoMapeo, Copiador, Documento, ResultadoMapeo } from '../tipos';

/**
 * Nómina. Los importes (devengados, deducciones, neto, aportes, `breakdown`) se
 * copian TAL CUAL: nada se recalcula. Lo que no cabe se reporta.
 */

const objeto = (v: unknown): Documento => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Documento) : {});

/** `pago: {medio, fecha}` → `pagoMedio`/`pagoFecha` (liquidaciones, prestaciones, quincenas). */
function aplanarPago(doc: Documento): Documento {
  const { pago, ...resto } = doc;
  if (pago === undefined || pago === null) return resto;
  const p = objeto(pago);
  return { ...resto, pagoMedio: p.medio, pagoFecha: p.fecha };
}

/**
 * Corrida → cabecera + colillas, como `CorridaNominaPgRepository.crear`: `totals.*` a
 * `totals*`, `pago.*` a `pago*` (`columnasDePago`), colillas a `payroll_run_slips` en su
 * orden (la colilla no tenía `_id`: id determinista por corrida y posición).
 */
function mapearCorrida(doc: Documento, ctx: ContextoMapeo): ResultadoMapeo {
  const t = objeto(doc.totals);
  const { totals: _t, slips: _s, pago, ...resto } = doc;
  const cabDoc: Documento = {
    ...resto,
    totalsDevengado: t.devengado,
    totalsDeducciones: t.deducciones,
    totalsNeto: t.neto,
    totalsAportes: t.aportes,
    totalsProvisiones: t.provisiones,
    totalsCosto: t.costo,
  };
  if (pago !== undefined && pago !== null) {
    const p = objeto(pago);
    Object.assign(cabDoc, { pagoMedio: p.medio, pagoFecha: p.fecha, pagoDeclaradoPor: p.declaradoPor, pagoDeclaradoEn: p.declaradoEn });
  }
  const cab = filaDirecta(R, cabDoc, ctx);
  const problemas = [...cab.problemas];
  const idCorrida = typeof cab.fila.id === 'string' ? cab.fila.id : '';
  const filas: ResultadoMapeo['filas'] = [{ tabla: R, fila: cab.fila }];
  const slips = Array.isArray(doc.slips) ? (doc.slips as Documento[]) : [];
  slips.forEach((s, i) => {
    const r = filaDirecta(S, { ...s, _id: undefined }, ctx, {
      fijas: { id: idDeterminista('colilla', idCorrida, String(i)), runId: idCorrida },
    });
    problemas.push(...r.problemas.map((p) => `colilla ${i}: ${p}`));
    filas.push({ tabla: S, fila: r.fila });
  });
  return { filas, problemas };
}

/**
 * Quincena → cabecera + líneas, como `QuincenaNominaPgRepository.crear`: cada línea
 * repite `period` y `estado` del padre (el índice `quincena_viva_unica` vive en ellas).
 */
function mapearQuincena(doc: Documento, ctx: ContextoMapeo): ResultadoMapeo {
  const { lineas: _l, ...resto } = doc;
  const cab = filaDirecta(Q, aplanarPago(resto), ctx);
  const problemas = [...cab.problemas];
  const idQuincena = typeof cab.fila.id === 'string' ? cab.fila.id : '';
  const filas: ResultadoMapeo['filas'] = [{ tabla: Q, fila: cab.fila }];
  const lineas = Array.isArray(doc.lineas) ? (doc.lineas as Documento[]) : [];
  // El estado de la cabecera ya con su default ('pagada'), como `fila!.estado`.
  const estado = cab.fila.estado ?? 'pagada';
  lineas.forEach((l, i) => {
    const r = filaDirecta(LQ, { ...l, _id: undefined }, ctx, {
      fijas: {
        id: idDeterminista('linea-quincena', idQuincena, String(i)),
        quincenaId: idQuincena,
        period: cab.fila.period,
        estado,
      },
    });
    problemas.push(...r.problemas.map((p) => `línea ${i}: ${p}`));
    filas.push({ tabla: LQ, fila: r.fila });
  });
  return { filas, problemas };
}

const sumaTotal = (campo: string, columna: keyof typeof R.$inferSelect) =>
  sumaMongoContraPg({ nombre: `suma totals.${campo}`, coleccion: 'payroll_runs', rutaMongo: `totals.${campo}`, tabla: R, columna: R[columna as 'totalsNeto'] });

export const copiadoresNomina: Copiador[] = [
  directo({ nombre: 'payroll_settings', alcance: 'empresa', coleccion: 'payroll_settings', tabla: payrollSettings, sumas: ['smmlv', 'auxilioTransporte', 'uvt'] }),
  {
    nombre: 'payroll_runs',
    alcance: 'empresa',
    coleccion: 'payroll_runs',
    tabla: R,
    hijas: [
      { tabla: S, arreglo: 'slips', sumas: ['salarioBase', 'diasTrabajados', 'totalDevengado', 'totalDeducciones', 'netoPagar', 'costoEmpleador', 'pagadoQuincena'] },
    ],
    mapear: mapearCorrida,
    verificaciones: [
      sumaTotal('devengado', 'totalsDevengado'),
      sumaTotal('deducciones', 'totalsDeducciones'),
      sumaTotal('neto', 'totalsNeto'),
      sumaTotal('aportes', 'totalsAportes'),
      sumaTotal('provisiones', 'totalsProvisiones'),
      sumaTotal('costo', 'totalsCosto'),
    ],
  },
  {
    nombre: 'payroll_quincenas',
    alcance: 'empresa',
    coleccion: 'payroll_quincenas',
    tabla: Q,
    sumas: ['total'],
    hijas: [
      { tabla: LQ, arreglo: 'lineas', sumas: ['dias', 'sueldo', 'auxilioTransporte', 'recargos', 'horasExtra', 'salud', 'pension', 'fsp', 'neto'] },
    ],
    mapear: mapearQuincena,
  },
  directo({ nombre: 'payroll_deductions', alcance: 'empresa', coleccion: 'payroll_deductions', tabla: payrollDeductions, sumas: ['amount'] }),
  directo({ nombre: 'payroll_novedades', alcance: 'empresa', coleccion: 'payroll_novedades', tabla: payrollNovedades, sumas: ['diasHabiles', 'salarioPromedio'] }),
  directo({
    nombre: 'payroll_liquidaciones',
    alcance: 'empresa',
    coleccion: 'payroll_liquidaciones',
    tabla: payrollLiquidaciones,
    sumas: ['salarioBase'],
    preparar: aplanarPago,
    verificaciones: [
      sumaMongoContraPg({
        nombre: 'suma breakdown.total',
        coleccion: 'payroll_liquidaciones',
        rutaMongo: 'breakdown.total',
        tabla: payrollLiquidaciones,
        expresion: sql`(${payrollLiquidaciones.breakdown} ->> 'total')::numeric`,
      }),
    ],
  }),
  directo({
    nombre: 'payroll_pagos_prestaciones',
    alcance: 'empresa',
    coleccion: 'payroll_pagos_prestaciones',
    tabla: payrollPagosPrestaciones,
    sumas: ['monto', 'retencionFuente', 'dias'],
    preparar: aplanarPago,
  }),
];
