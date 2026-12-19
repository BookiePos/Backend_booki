import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { TableStatus } from '../../domain/restaurant.constants';
import type { CambiosMesa, MesaData, NuevaMesa } from '../../domain/restaurante';
import type { MesaRepository } from '../../domain/repositories/mesa.repository';
import { RestaurantTable, RestaurantTableDocument } from '../schemas/restaurant-table.schema';
import { aPlano, idValido, oid } from './plano';

const plano = (doc: RestaurantTableDocument): MesaData => aPlano<MesaData>(doc);

/**
 * Mesas sobre Mongo (`restaurant_tables`). Las referencias (`sedeId`,
 * `currentOrderId`) se guardan como ObjectId: con Mongoose 9 esos
 * `@Prop({ type: Types.ObjectId })` quedan Mixed y NO convierten cadenas.
 */
@Injectable()
export class MesaMongoRepository implements MesaRepository {
  constructor(@InjectModel(RestaurantTable.name) private readonly mesas: Model<RestaurantTableDocument>) {}

  async listar(sedeIds: readonly string[] | null): Promise<MesaData[]> {
    const filtro = sedeIds ? { sedeId: { $in: sedeIds.map(oid) } } : {};
    const docs = await this.mesas.find(filtro).sort({ zone: 1, name: 1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<MesaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.mesas.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nueva: NuevaMesa): Promise<MesaData> {
    const doc = await this.mesas.create({ ...nueva, sedeId: oid(nueva.sedeId) });
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosMesa): Promise<MesaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.mesas.findById(id).exec();
    if (!doc) return null;
    if (cambios.name !== undefined) doc.name = cambios.name;
    if (cambios.zone !== undefined) doc.zone = cambios.zone;
    if (cambios.seats !== undefined) doc.seats = cambios.seats;
    if (cambios.active !== undefined) doc.active = cambios.active;
    await doc.save();
    return plano(doc);
  }

  async eliminar(id: string): Promise<void> {
    if (!idValido(id)) return;
    await this.mesas.deleteOne({ _id: oid(id) }).exec();
  }

  async ocupar(id: string, comandaId: string): Promise<void> {
    await this.mesas
      .updateOne({ _id: oid(id) }, { status: 'occupied', currentOrderId: oid(comandaId) })
      .exec();
  }

  async cambiarEstado(id: string, estado: TableStatus): Promise<void> {
    await this.mesas.updateOne({ _id: oid(id) }, { status: estado }).exec();
  }

  async liberar(id: string): Promise<void> {
    await this.mesas.updateOne({ _id: oid(id) }, { status: 'free', currentOrderId: null }).exec();
  }
}
