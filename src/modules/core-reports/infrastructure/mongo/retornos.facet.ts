import type { PipelineStage } from 'mongoose';

const TZ = 'America/Bogota';

/** `$facet` sobre `sale_returns`, agrupado por día de Colombia, sede, medio, motivo y producto. */
export const RETURNS_FACET: Extract<PipelineStage, { $facet: unknown }>['$facet'] =
  {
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
          amount: { $sum: '$refundTotal' },
          tax: { $sum: '$refundTax' },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ],
    bySede: [
      {
        $group: {
          _id: '$sedeId',
          amount: { $sum: '$refundTotal' },
          count: { $sum: 1 },
        },
      },
    ],
    byMethod: [
      {
        $group: {
          _id: '$refundMethod',
          amount: { $sum: '$refundTotal' },
          count: { $sum: 1 },
        },
      },
      { $sort: { amount: -1 } },
    ],
    byReason: [
      {
        $group: {
          _id: '$reason',
          amount: { $sum: '$refundTotal' },
          count: { $sum: 1 },
        },
      },
      { $sort: { amount: -1 } },
    ],
    products: [
      { $unwind: '$lines' },
      {
        $group: {
          _id: '$lines.productId',
          name: { $first: '$lines.name' },
          qty: { $sum: '$lines.qty' },
          refund: { $sum: '$lines.refund' },
        },
      },
      { $sort: { refund: -1 } },
    ],
    totals: [
      {
        $group: {
          _id: null,
          amount: { $sum: '$refundTotal' },
          tax: { $sum: '$refundTax' },
          count: { $sum: 1 },
        },
      },
    ],
  };
