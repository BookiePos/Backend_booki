/**
 * Lo que los agregados del reporte de ventas entregan al caso de uso: las
 * referencias (sede, producto) ya vienen como cadena.
 */

/** Lo que devuelve el agregado de devoluciones. */
export interface RetornosFacet {
  days: { _id: string; amount: number; tax: number; count: number }[];
  bySede: { _id: string | null; amount: number; count: number }[];
  byMethod: { _id: string; amount: number; count: number }[];
  byReason: { _id: string; amount: number; count: number }[];
  products: {
    _id: string | null;
    name: string;
    qty: number;
    refund: number;
  }[];
  totals: { amount: number; tax: number; count: number }[];
}

/** Lo que trae el agregado de ventas (`status: completed`). */
export interface VentasFacet {
  days: { _id: string; revenue: number; tax: number; tickets: number }[];
  bySede: { _id: string | null; revenue: number; tickets: number }[];
  topProducts: {
    _id: string | null;
    name: string;
    qty: number;
    revenue: number;
  }[];
  totals: { revenue: number; tax: number; tickets: number }[];
}

/** El agregado de ventas completo, con la hora y el medio de pago que no se netean. */
export interface VentasReporteFacet extends VentasFacet {
  hours: { _id: number; revenue: number; tickets: number }[];
  byMethod: { _id: string; revenue: number; collected: number; tickets: number }[];
}

/** Alcance de un reporte de ventas: sedes (`null` = todas) y rango de fechas de creación. */
export interface FiltroReporteVentas {
  sedeIds: readonly string[] | null;
  desde?: Date;
  hasta?: Date;
}
