import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  CambiosComanda,
  ComandaData,
  NuevaComanda,
  NuevoItemComanda,
} from '../../domain/restaurante';
import type { ComandaRepository } from '../../domain/repositories/comanda.repository';
import type { TotalesComanda } from '../../domain/totales-comanda';
import { RestaurantOrder, RestaurantOrderDocument } from '../schemas/restaurant-order.schema';
import { aPlano, conObjectIds, idValido, oid } from './plano';

const plano = (doc: RestaurantOrderDocument): ComandaData => aPlano<ComandaData>(doc);

/**
 * Las referencias se guardan como ObjectId: con Mongoose 9 los
 * `@Prop({ type: Types.ObjectId })` quedan Mixed y NO convierten cadenas, y
 * los filtros (`sedeId: { $in: [oid] }`) buscan ObjectId.
 */
const items = <T extends NuevoItemComanda>(ls: T[]): T[] => conObjectIds(ls, ['productId']);

/** Comandas sobre Mongo (`restaurant_orders`). */
@Injectable()
export class ComandaMongoRepository implements ComandaRepository {
  constructor(@InjectModel(RestaurantOrder.name) private readonly comandas: Model<RestaurantOrderDocument>) {}

  async crear(nueva: NuevaComanda): Promise<ComandaData> {
    const doc = await this.comandas.create({
      ...nueva,
      sedeId: oid(nueva.sedeId),
      tableId: oid(nueva.tableId),
      items: [],
    });
    return plano(doc);
  }

  async listar(filtro: { sedeIds: readonly string[] | null; estado?: string }): Promise<ComandaData[]> {
    const f: Record<string, unknown> = {};
    if (filtro.sedeIds) f.sedeId = { $in: filtro.sedeIds.map(oid) };
    if (filtro.estado) f.status = filtro.estado;
    const docs = await this.comandas.find(f).sort({ createdAt: -1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<ComandaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.comandas.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  private fijarTotales(doc: RestaurantOrderDocument, t: TotalesComanda): void {
    doc.subtotal = t.subtotal;
    doc.incAmount = t.incAmount;
    doc.tipAmount = t.tipAmount;
    doc.total = t.total;
  }

  async agregarItems(id: string, nuevos: NuevoItemComanda[], totales: TotalesComanda): Promise<ComandaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.comandas.findById(id).exec();
    if (!doc) return null;
    for (const it of items(nuevos)) doc.items.push(it as unknown as (typeof doc.items)[number]);
    this.fijarTotales(doc, totales);
    await doc.save();
    return plano(doc);
  }

  async quitarItem(id: string, itemId: string, totales: TotalesComanda): Promise<ComandaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.comandas.findById(id).exec();
    if (!doc) return null;
    // Los ítems son subdocumentos con _id propio (schema con _id:true).
    const lista = doc.items as unknown as { _id: { toString(): string } }[];
    const idx = lista.findIndex((i) => i._id.toString() === itemId);
    if (idx !== -1) doc.items.splice(idx, 1);
    this.fijarTotales(doc, totales);
    await doc.save();
    return plano(doc);
  }

  async enviarACocina(id: string, enviadaEn: Date): Promise<ComandaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.comandas.findById(id).exec();
    if (!doc) return null;
    for (const i of doc.items) i.sentToKitchen = true;
    doc.status = 'sent';
    doc.sentAt = enviadaEn;
    await doc.save();
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosComanda): Promise<ComandaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.comandas.findById(id).exec();
    if (!doc) return null;
    if (cambios.status !== undefined) doc.status = cambios.status;
    if (cambios.tipRate !== undefined) doc.tipRate = cambios.tipRate;
    if (cambios.tipAccepted !== undefined) doc.tipAccepted = cambios.tipAccepted;
    if (cambios.totales) this.fijarTotales(doc, cambios.totales);
    if (cambios.posOrderId === null) doc.set('posOrderId', undefined);
    else if (cambios.posOrderId !== undefined) doc.posOrderId = oid(cambios.posOrderId);
    if (cambios.billedAt !== undefined) doc.billedAt = cambios.billedAt;
    if (cambios.closedAt !== undefined) doc.closedAt = cambios.closedAt;
    if (cambios.cancelReason !== undefined) doc.cancelReason = cambios.cancelReason;
    await doc.save();
    return plano(doc);
  }
}
