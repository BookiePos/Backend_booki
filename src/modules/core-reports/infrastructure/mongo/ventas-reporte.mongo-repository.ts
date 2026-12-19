import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Sale, SaleDocument } from '../../../sales/infrastructure/schemas/sale.schema';
import {
  SaleReturn,
  SaleReturnDocument,
} from '../../../sales/infrastructure/schemas/sale-return.schema';
import type {
  FiltroReporteVentas,
  RetornosFacet,
  VentasReporteFacet,
} from '../../domain/reporte-ventas';
import type { VentasReporteRepository } from '../../domain/repositories/ventas-reporte.repository';
import { BY_METHOD_PIPELINE } from './by-method.pipeline';
import { RETURNS_FACET } from './retornos.facet';

/** Colombia no tiene horario de verano: el desfase es fijo. */
const TZ = 'America/Bogota';

type Ref = Types.ObjectId | null;
const aCadena = (id: Ref | undefined): string | null => (id ? String(id) : null);

/** Agregados de ventas y devoluciones sobre Mongo (`sales`, `sale_returns`). */
@Injectable()
export class VentasReporteMongoRepository implements VentasReporteRepository {
  constructor(
    @InjectModel(Sale.name) private readonly sales: Model<SaleDocument>,
    @InjectModel(SaleReturn.name) private readonly saleReturns: Model<SaleReturnDocument>,
  ) {}

  async agregados(
    filtro: FiltroReporteVentas,
  ): Promise<{ ventas: VentasReporteFacet | undefined; retornos: RetornosFacet | undefined }> {
    const match: Record<string, unknown> = { status: 'completed' };
    if (filtro.sedeIds) {
      match.sedeId = { $in: filtro.sedeIds.map((s) => new Types.ObjectId(s)) };
    }
    if (filtro.desde || filtro.hasta) {
      const range: Record<string, Date> = {};
      if (filtro.desde) range.$gte = filtro.desde;
      if (filtro.hasta) range.$lte = filtro.hasta;
      match.createdAt = range;
    }
    // Devoluciones con la MISMA regla de sede y fechas, sin filtro de status:
    // restan el día en que ocurren (R3, revisión 1.16).
    const returnsMatch: Record<string, unknown> = { ...match };
    delete returnsMatch.status;
    const [[facet], [retornos]] = (await Promise.all([
      this.sales
        .aggregate([
      { $match: match },
      {
        $facet: {
          days: [
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: '%Y-%m-%d',
                    date: '$createdAt',
                    timezone: TZ,
                  },
                },
                revenue: { $sum: '$total' },
                tax: { $sum: '$taxTotal' },
                tickets: { $sum: 1 },
              },
            },
            { $sort: { _id: 1 } },
          ],
          // Por hora de Colombia (0–23), para la curva del día en Inicio.
          // Va en bruto: las devoluciones no tienen una hora que valga
          // comparar contra la de la venta, y la cifra del día ya sale
          // neteada en `days`.
          hours: [
            {
              $group: {
                _id: { $hour: { date: '$createdAt', timezone: TZ } },
                revenue: { $sum: '$total' },
                tickets: { $sum: 1 },
              },
            },
            { $sort: { _id: 1 } },
          ],
          // Cobro mixto (ítem 6.9): ver `BY_METHOD_PIPELINE`.
          byMethod: BY_METHOD_PIPELINE,
          bySede: [
            {
              $group: {
                _id: '$sedeId',
                revenue: { $sum: '$total' },
                tickets: { $sum: 1 },
              },
            },
            { $sort: { revenue: -1 } },
          ],
          topProducts: [
            { $unwind: '$lines' },
            {
              $group: {
                _id: '$lines.productId',
                name: { $first: '$lines.name' },
                qty: { $sum: '$lines.qty' },
                // Neto del descuento de línea: `lines.refund` ya va
                // descontado, así que restarlo de un bruto descuadraba.
                revenue: {
                  $sum: {
                    $subtract: [
                      '$lines.lineTotal',
                      { $ifNull: ['$lines.discountAmount', 0] },
                    ],
                  },
                },
              },
            },
            { $sort: { revenue: -1 } },
            // Holgura para el neteo de devoluciones: el top 10 se recorta
            // después de restarlas.
            { $limit: 50 },
          ],
          totals: [
            {
              $group: {
                _id: null,
                revenue: { $sum: '$total' },
                tax: { $sum: '$taxTotal' },
                tickets: { $sum: 1 },
              },
            },
          ],
        },
      },
    ])
        .exec(),
      this.saleReturns
        .aggregate([{ $match: returnsMatch }, { $facet: RETURNS_FACET }])
        .exec(),
    ])) as [
      (
        | (Omit<VentasReporteFacet, 'bySede' | 'topProducts'> & {
            bySede: { _id: Ref; revenue: number; tickets: number }[];
            topProducts: { _id: Ref; name: string; qty: number; revenue: number }[];
          })
        | undefined
      )[],
      (
        | (Omit<RetornosFacet, 'bySede' | 'products'> & {
            bySede: { _id: Ref; amount: number; count: number }[];
            products: { _id: Ref; name: string; qty: number; refund: number }[];
          })
        | undefined
      )[],
    ];
    return {
      ventas: facet && {
        ...facet,
        bySede: facet.bySede.map((r) => ({ ...r, _id: aCadena(r._id) })),
        topProducts: facet.topProducts.map((r) => ({ ...r, _id: aCadena(r._id) })),
      },
      retornos: retornos && {
        ...retornos,
        bySede: retornos.bySede.map((r) => ({ ...r, _id: aCadena(r._id) })),
        products: retornos.products.map((r) => ({ ...r, _id: aCadena(r._id) })),
      },
    };
  }
}
