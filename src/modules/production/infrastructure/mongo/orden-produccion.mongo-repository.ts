import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  CambiosOrdenProduccion,
  CierreOrden,
  CosteoOrden,
  NuevaOrdenProduccion,
  OrdenProduccionData,
  RenglonOrdenData,
  UltimaOrdenTerminada,
} from '../../domain/produccion';
import {
  OPEN_PRODUCTION_STATUSES,
  type ProductionOrderStatus,
} from '../../domain/production.constants';
import type { OrdenProduccionRepository } from '../../domain/repositories/orden-produccion.repository';
import { ProductionOrder, ProductionOrderDocument } from '../schemas/production-order.schema';
import { aPlano, conObjectIds, idValido, oid } from './plano';

const plano = (doc: ProductionOrderDocument): OrdenProduccionData => aPlano<OrdenProduccionData>(doc);

/**
 * Las referencias se guardan como ObjectId: con Mongoose 9 los
 * `@Prop({ type: Types.ObjectId })` quedan Mixed y NO convierten cadenas, y
 * los filtros (`sedeId: { $in: [oid] }`, `productId: { $in: [oid] }`) buscan
 * ObjectId.
 */
const renglones = (ls: RenglonOrdenData[]): RenglonOrdenData[] => conObjectIds(ls, ['productId']);

/** Órdenes de producción sobre Mongo (`production_orders`). */
@Injectable()
export class OrdenProduccionMongoRepository implements OrdenProduccionRepository {
  constructor(@InjectModel(ProductionOrder.name) private readonly ordenes: Model<ProductionOrderDocument>) {}

  async crear(nueva: NuevaOrdenProduccion): Promise<OrdenProduccionData> {
    const doc = await this.ordenes.create({
      ...nueva,
      sedeId: oid(nueva.sedeId),
      bomId: nueva.bomId ? oid(nueva.bomId) : undefined,
      productId: oid(nueva.productId),
      lines: renglones(nueva.lines),
    });
    return plano(doc);
  }

  async listar(filtro: {
    sedeIds: readonly string[] | null;
    estado?: ProductionOrderStatus;
  }): Promise<OrdenProduccionData[]> {
    const f: Record<string, unknown> = {};
    if (filtro.sedeIds) f.sedeId = { $in: filtro.sedeIds.map(oid) };
    if (filtro.estado) f.status = filtro.estado;
    const docs = await this.ordenes.find(f).sort({ createdAt: -1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<OrdenProduccionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.ordenes.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorNumeros(numeros: readonly string[]): Promise<OrdenProduccionData[]> {
    const docs = await this.ordenes.find({ number: { $in: [...numeros] } }).exec();
    return docs.map(plano);
  }

  async actualizar(id: string, cambios: CambiosOrdenProduccion): Promise<OrdenProduccionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.ordenes.findById(id).exec();
    if (!doc) return null;
    if (cambios.date !== undefined) doc.date = cambios.date;
    if (cambios.note !== undefined) doc.note = cambios.note;
    if (cambios.insumos) {
      doc.lines = renglones(cambios.insumos.lines) as unknown as typeof doc.lines;
      doc.extraCost = cambios.insumos.extraCost;
      doc.packagingCost = cambios.insumos.packagingCost;
      doc.bomId = (cambios.insumos.bomId ? oid(cambios.insumos.bomId) : undefined) as typeof doc.bomId;
    }
    if (cambios.plannedQty !== undefined) doc.plannedQty = cambios.plannedQty;
    await doc.save();
    return plano(doc);
  }

  async cambiarEstado(id: string, estado: ProductionOrderStatus): Promise<OrdenProduccionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.ordenes.findById(id).exec();
    if (!doc) return null;
    doc.status = estado;
    await doc.save();
    return plano(doc);
  }

  async reservarCierre(id: string, cierre: CierreOrden): Promise<OrdenProduccionData | null> {
    if (!idValido(id)) return null;
    // Condicionado al estado abierto: si otra llamada ya cerró la orden, no
    // casa y el servicio no vuelve a mover stock (idempotencia del cierre).
    const doc = await this.ordenes
      .findOneAndUpdate(
        { _id: oid(id), status: { $in: OPEN_PRODUCTION_STATUSES } },
        {
          $set: {
            status: 'done',
            producedQty: cierre.producedQty,
            extraCost: cierre.extraCost,
            packagingCost: cierre.packagingCost,
            lotCode: cierre.lotCode,
            expiresAt: cierre.expiresAt,
            note: cierre.note,
            completedAt: cierre.completedAt,
            completedByEmail: cierre.completedByEmail,
            ...Object.fromEntries(cierre.consumidos.map((qty, i) => [`lines.${i}.qtyConsumed`, qty])),
          },
        },
        { new: true },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async registrarCosteo(id: string, costeo: CosteoOrden): Promise<OrdenProduccionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.ordenes.findById(id).exec();
    if (!doc) return null;
    doc.materialsCost = costeo.materialsCost;
    doc.totalCost = costeo.totalCost;
    doc.unitCost = costeo.unitCost;
    doc.lines.forEach((line, i) => {
      const r = costeo.renglones[i];
      if (!r) return;
      line.subtotal = r.subtotal;
      line.unitCost = r.unitCost;
    });
    await doc.save();
    return plano(doc);
  }

  async ultimasTerminadasPorProducto(productIds: readonly string[]): Promise<UltimaOrdenTerminada[]> {
    const filas = await this.ordenes.aggregate<{
      _id: unknown;
      order: {
        _id: unknown;
        number: string;
        date: string;
        completedAt?: Date;
        producedQty: number;
        unitCost: number;
        totalCost: number;
      };
    }>([
      { $match: { productId: { $in: productIds.map(oid) }, status: 'done' } },
      { $sort: { completedAt: -1 } },
      { $group: { _id: '$productId', order: { $first: '$$ROOT' } } },
    ]);
    return filas.map((r) => ({
      productId: String(r._id),
      id: String(r.order._id),
      number: r.order.number,
      date: r.order.date,
      completedAt: r.order.completedAt,
      producedQty: r.order.producedQty,
      unitCost: r.order.unitCost,
      totalCost: r.order.totalCost,
    }));
  }
}
