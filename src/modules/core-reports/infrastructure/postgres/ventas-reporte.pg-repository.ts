import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { FiltroReporteVentas, RetornosFacet, VentasReporteFacet } from '../../domain/reporte-ventas';
import type { VentasReporteRepository } from '../../domain/repositories/ventas-reporte.repository';

/** Colombia no tiene horario de verano: el desfase es fijo (el mismo `TZ` del pipeline de Mongo). */
const TZ = 'America/Bogota';

/** Día de Colombia (`%Y-%m-%d`) de una fecha con zona. */
const dia = (columna: string) => sql.raw(`to_char(${columna} at time zone '${TZ}', 'YYYY-MM-DD')`);

type Fila = Record<string, unknown>;

/** `execute` devuelve un arreglo (postgres.js) o `{ rows }` (PGlite). */
async function filas(tx: TxPg, consulta: SQL): Promise<Fila[]> {
  const r = (await tx.execute(consulta)) as unknown as Fila[] | { rows: Fila[] };
  return Array.isArray(r) ? r : r.rows;
}

/** `numeric`/`bigint` llegan como texto desde el driver; `null` (suma sin filas con valor) es 0, como `$sum`. */
const n = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const cadenaONulo = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/**
 * Agregados del reporte de ventas sobre Postgres. Es la traducción a SQL de los
 * `$facet` de Mongo (`ventas-reporte.mongo-repository.ts`, `by-method.pipeline.ts`,
 * `retornos.facet.ts`): mismos filtros, mismas sumas, misma forma. Las sumas van
 * sobre `numeric` (exactas); el único redondeo es el `$round` de `byMethod`, que
 * en Mongo es «mitad al par» (distinto del `round` de Postgres, que redondea la
 * mitad hacia arriba): se imita explícitamente.
 *
 * Un `$facet` de Mongo devuelve siempre un documento (con arreglos vacíos si no
 * hay filas); aquí también.
 */
@Injectable()
export class VentasReportePgRepository implements VentasReporteRepository {
  constructor(private readonly pg: PostgresService) {}

  async agregados(
    filtro: FiltroReporteVentas,
  ): Promise<{ ventas: VentasReporteFacet | undefined; retornos: RetornosFacet | undefined }> {
    const empresa = empresaParaConsulta();
    // Sedes y fechas: la MISMA regla para ventas y devoluciones; solo las ventas filtran el estado.
    const alcance = (alias: string): SQL[] => {
      const c: SQL[] = [sql`${sql.raw(alias)}.business_id = ${empresa}`];
      if (filtro.sedeIds) {
        c.push(
          filtro.sedeIds.length
            ? sql`${sql.raw(alias)}.sede_id in (${sql.join(filtro.sedeIds.map((s) => sql`${s}`), sql`, `)})`
            : sql`false`,
        );
      }
      if (filtro.desde) c.push(sql`${sql.raw(alias)}.created_at >= ${filtro.desde.toISOString()}::timestamptz`);
      if (filtro.hasta) c.push(sql`${sql.raw(alias)}.created_at <= ${filtro.hasta.toISOString()}::timestamptz`);
      return c;
    };
    const dondeVentas = sql.join([...alcance('s'), sql`s.status = 'completed'`], sql` and `);
    const dondeDevoluciones = sql.join(alcance('r'), sql` and `);

    return this.pg.tenantTx(async (tx) => ({
      ventas: await this.ventas(tx, dondeVentas),
      retornos: await this.retornos(tx, dondeDevoluciones),
    }));
  }

  private async ventas(tx: TxPg, donde: SQL): Promise<VentasReporteFacet> {
    const days = await filas(
      tx,
      sql`select ${dia('s.created_at')} as id, sum(s.total) as revenue, sum(s.tax_total) as tax, count(*) as tickets
          from app.sales s where ${donde} group by 1 order by 1`,
    );
    // Por hora de Colombia (0–23), en bruto.
    const hours = await filas(
      tx,
      sql`select extract(hour from s.created_at at time zone ${TZ})::int as id, sum(s.total) as revenue, count(*) as tickets
          from app.sales s where ${donde} group by 1 order by 1`,
    );
    // Cobro mixto: cada medio de `payments` es una parte (o el medio único cubre todo lo cobrado).
    // El ingreso se reparte `total * parte / cobrado`, se suma y SOLO entonces se redondea.
    const byMethod = await filas(
      tx,
      sql`with base as (
            select s.total, (s.total + s.tip + s.delivery_fee) as due, s.payment, s.payments,
                   case when jsonb_typeof(s.payments) = 'array' then jsonb_array_length(s.payments) else 0 end as n
              from app.sales s where ${donde}
          ), partes as (
            select b.total, b.due, e ->> 'method' as method, (e ->> 'amount')::numeric as amount
              from base b, jsonb_array_elements(case when b.n > 0 then b.payments else '[]'::jsonb end) e
             where b.n > 0
            union all
            select b.total, b.due, b.payment ->> 'method', b.due from base b where b.n = 0
          ), agrupado as (
            select method as id,
                   sum(case when due > 0 then total * amount / due else total end) as revenue,
                   sum(amount) as collected, count(*) as tickets
              from partes group by method
          )
          select id,
                 case when revenue - floor(revenue) = 0.5 then 2 * round(revenue / 2) else round(revenue) end as revenue,
                 collected, tickets
            from agrupado
           order by 2 desc, id collate "C" asc nulls last`,
    );
    const bySede = await filas(
      tx,
      sql`select s.sede_id as id, sum(s.total) as revenue, count(*) as tickets
          from app.sales s where ${donde} group by s.sede_id order by 2 desc, s.sede_id collate "C"`,
    );
    // Neto del descuento de línea; el nombre es el primero que aparece (orden de venta y de línea).
    const topProducts = await filas(
      tx,
      sql`select l.product_id as id, (array_agg(l.name order by s.seq, l.position))[1] as name,
                 sum(l.qty) as qty, sum(l.line_total - coalesce(l.discount_amount, 0)) as revenue
            from app.sales s
            join app.sale_lines l on l.sale_id = s.id and l.business_id = s.business_id
           where ${donde}
           group by l.product_id order by 4 desc, l.product_id collate "C" limit 50`,
    );
    const totals = await filas(
      tx,
      sql`select sum(s.total) as revenue, sum(s.tax_total) as tax, count(*) as tickets
          from app.sales s where ${donde} having count(*) > 0`,
    );
    return {
      days: days.map((r) => ({ _id: String(r.id), revenue: n(r.revenue), tax: n(r.tax), tickets: n(r.tickets) })),
      hours: hours.map((r) => ({ _id: n(r.id), revenue: n(r.revenue), tickets: n(r.tickets) })),
      byMethod: byMethod.map((r) => ({
        _id: cadenaONulo(r.id) as string,
        revenue: n(r.revenue),
        collected: n(r.collected),
        tickets: n(r.tickets),
      })),
      bySede: bySede.map((r) => ({ _id: cadenaONulo(r.id), revenue: n(r.revenue), tickets: n(r.tickets) })),
      topProducts: topProducts.map((r) => ({
        _id: cadenaONulo(r.id),
        name: r.name as string,
        qty: n(r.qty),
        revenue: n(r.revenue),
      })),
      totals: totals.map((r) => ({ revenue: n(r.revenue), tax: n(r.tax), tickets: n(r.tickets) })),
    };
  }

  private async retornos(tx: TxPg, donde: SQL): Promise<RetornosFacet> {
    const days = await filas(
      tx,
      sql`select ${dia('r.created_at')} as id, sum(r.refund_total) as amount, sum(r.refund_tax) as tax, count(*) as count
          from app.sale_returns r where ${donde} group by 1 order by 1`,
    );
    const agrupar = (columna: string) =>
      filas(
        tx,
        sql`select ${sql.raw(`r.${columna}`)} as id, sum(r.refund_total) as amount, count(*) as count
            from app.sale_returns r where ${donde} group by ${sql.raw(`r.${columna}`)} order by 2 desc, ${sql.raw(`r.${columna}`)} collate "C" asc nulls last`,
      );
    const bySede = await agrupar('sede_id');
    const byMethod = await agrupar('refund_method');
    const byReason = await agrupar('reason');
    const products = await filas(
      tx,
      sql`select e ->> 'productId' as id,
                 (array_agg(e ->> 'name' order by r.seq, p.pos))[1] as name,
                 sum((e ->> 'qty')::numeric) as qty, sum((e ->> 'refund')::numeric) as refund
            from app.sale_returns r, jsonb_array_elements(r.lines) with ordinality as p(e, pos)
           where ${donde}
           group by e ->> 'productId' order by 4 desc, (e ->> 'productId') collate "C" asc nulls last`,
    );
    const totals = await filas(
      tx,
      sql`select sum(r.refund_total) as amount, sum(r.refund_tax) as tax, count(*) as count
          from app.sale_returns r where ${donde} having count(*) > 0`,
    );
    return {
      days: days.map((r) => ({ _id: String(r.id), amount: n(r.amount), tax: n(r.tax), count: n(r.count) })),
      bySede: bySede.map((r) => ({ _id: cadenaONulo(r.id), amount: n(r.amount), count: n(r.count) })),
      byMethod: byMethod.map((r) => ({ _id: cadenaONulo(r.id) as string, amount: n(r.amount), count: n(r.count) })),
      byReason: byReason.map((r) => ({ _id: cadenaONulo(r.id) as string, amount: n(r.amount), count: n(r.count) })),
      products: products.map((r) => ({
        _id: cadenaONulo(r.id),
        name: r.name as string,
        qty: n(r.qty),
        refund: n(r.refund),
      })),
      totals: totals.map((r) => ({ amount: n(r.amount), tax: n(r.tax), count: n(r.count) })),
    };
  }
}
