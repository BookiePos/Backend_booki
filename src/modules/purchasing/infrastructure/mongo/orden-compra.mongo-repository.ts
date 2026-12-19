import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  CambiosOrdenCompra,
  NuevaOrdenCompra,
  OrdenCompraData,
  RecepcionData,
  RenglonCompraData,
} from '../../domain/compras';
import type { PurchaseOrderStatus } from '../../domain/purchasing.constants';
import type { OrdenCompraRepository } from '../../domain/repositories/orden-compra.repository';
import { PurchaseOrder, PurchaseOrderDocument } from '../schemas/purchase-order.schema';
import { aPlano, conObjectIds, idValido, oid } from './plano';

const plano = (doc: PurchaseOrderDocument): OrdenCompraData => aPlano<OrdenCompraData>(doc);

/**
 * Las referencias se guardan como ObjectId: con Mongoose 9 los
 * `@Prop({ type: Types.ObjectId })` quedan Mixed y NO convierten cadenas, y
 * los filtros (`sedeId: { $in: [oid] }`) buscan ObjectId.
 */
const renglones = (ls: RenglonCompraData[]): RenglonCompraData[] => conObjectIds(ls, ['productId']);

/** Órdenes de compra sobre Mongo (`purchase_orders`). */
@Injectable()
export class OrdenCompraMongoRepository implements OrdenCompraRepository {
  constructor(@InjectModel(PurchaseOrder.name) private readonly ordenes: Model<PurchaseOrderDocument>) {}

  nuevoIdRecepcion(): string {
    return new Types.ObjectId().toString();
  }

  async crear(nueva: NuevaOrdenCompra): Promise<OrdenCompraData> {
    const doc = await this.ordenes.create({
      ...nueva,
      sedeId: oid(nueva.sedeId),
      supplierId: nueva.supplierId ? oid(nueva.supplierId) : undefined,
      lines: renglones(nueva.lines),
    });
    return plano(doc);
  }

  async listar(filtro: {
    sedeIds: readonly string[] | null;
    estado?: PurchaseOrderStatus;
  }): Promise<OrdenCompraData[]> {
    const f: Record<string, unknown> = {};
    if (filtro.sedeIds) f.sedeId = { $in: filtro.sedeIds.map(oid) };
    if (filtro.estado) f.status = filtro.estado;
    const docs = await this.ordenes.find(f).sort({ createdAt: -1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<OrdenCompraData | null> {
    if (!idValido(id)) return null;
    const doc = await this.ordenes.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async actualizar(id: string, cambios: CambiosOrdenCompra): Promise<OrdenCompraData | null> {
    if (!idValido(id)) return null;
    const doc = await this.ordenes.findById(id).exec();
    if (!doc) return null;
    if (cambios.supplierId !== undefined) doc.supplierId = oid(cambios.supplierId);
    if (cambios.supplierName !== undefined) doc.supplierName = cambios.supplierName;
    if (cambios.expectedDate !== undefined) doc.expectedDate = cambios.expectedDate;
    if (cambios.note !== undefined) doc.note = cambios.note;
    if (cambios.renglones) {
      doc.lines = renglones(cambios.renglones.lines) as unknown as typeof doc.lines;
      doc.subtotal = cambios.renglones.subtotal;
      doc.taxAmount = cambios.renglones.taxAmount;
      doc.total = cambios.renglones.total;
    }
    await doc.save();
    return plano(doc);
  }

  async cambiarEstado(id: string, estado: PurchaseOrderStatus): Promise<OrdenCompraData | null> {
    if (!idValido(id)) return null;
    const doc = await this.ordenes.findById(id).exec();
    if (!doc) return null;
    doc.status = estado;
    await doc.save();
    return plano(doc);
  }

  async reservarAvance(
    id: string,
    lineIndex: number,
    qty: number,
    tope: number,
  ): Promise<OrdenCompraData | null> {
    const doc = await this.ordenes
      .findOneAndUpdate(
        { _id: oid(id), [`lines.${lineIndex}.qtyReceived`]: { $lte: tope } },
        { $inc: { [`lines.${lineIndex}.qtyReceived`]: qty } },
        { new: true },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async devolverAvance(id: string, lineIndex: number, qty: number): Promise<void> {
    await this.ordenes
      .updateOne({ _id: oid(id) }, { $inc: { [`lines.${lineIndex}.qtyReceived`]: -qty } })
      .exec();
  }

  async registrarRecepcion(id: string, recepcion: RecepcionData, estado: PurchaseOrderStatus): Promise<void> {
    await this.ordenes
      .updateOne(
        { _id: oid(id) },
        {
          $push: { receipts: conObjectIds(recepcion, ['_id', 'payableId']) },
          $set: { status: estado },
        },
      )
      .exec();
  }
}
