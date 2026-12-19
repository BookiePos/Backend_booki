import type { FiltroReporteVentas, RetornosFacet, VentasReporteFacet } from '../reporte-ventas';

export const VENTAS_REPORTE_REPOSITORY = Symbol('VentasReporteRepository');

/**
 * Agregados de solo lectura sobre ventas y devoluciones de la empresa activa
 * para el reporte de ventas. Las ventas cuentan solo las completadas; las
 * devoluciones, con la misma regla de sede y fechas, sin filtro de estado.
 */
export interface VentasReporteRepository {
  /** `undefined` en cada agregado cuando no hay filas que agrupar. */
  agregados(
    filtro: FiltroReporteVentas,
  ): Promise<{ ventas: VentasReporteFacet | undefined; retornos: RetornosFacet | undefined }>;
}
