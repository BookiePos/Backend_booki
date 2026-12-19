import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { CambiosDescuento, DescuentoData, NuevoDescuento } from '../../domain/discount';
import type { DescuentoRepository } from '../../domain/repositories/descuento.repository';
import { Discount, DiscountDocument } from '../schemas/discount.schema';
import { aPlano, idValido, oid } from './plano';

const plano = (doc: DiscountDocument): DescuentoData => aPlano<DescuentoData>(doc, ['sedeId']);

/** Descuentos por sede sobre Mongo. */
@Injectable()
export class DescuentoMongoRepository implements DescuentoRepository {
  constructor(@InjectModel(Discount.name) private readonly model: Model<DiscountDocument>) {}

  async listarDeSede(sedeId: string): Promise<DescuentoData[]> {
    // `sedeId` es Mixed en el esquema: se filtra con ObjectId, como se guarda.
    const docs = await this.model.find({ sedeId: oid(sedeId) }).sort({ active: -1, name: 1 }).exec();
    return docs.map(plano);
  }

  async activosDeSede(sedeId: string, ids: readonly string[]): Promise<DescuentoData[]> {
    const docs = await this.model
      .find({ _id: { $in: ids.map(oid) }, sedeId: oid(sedeId), active: true })
      .exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<DescuentoData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nuevo: NuevoDescuento): Promise<DescuentoData> {
    const doc = await this.model.create({ ...nuevo, sedeId: oid(nuevo.sedeId) } as never);
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosDescuento): Promise<DescuentoData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    const { name, type, value, active } = cambios;
    if (name !== undefined) doc.name = name;
    if (type !== undefined) doc.type = type;
    if (value !== undefined) doc.value = value;
    if (active !== undefined) doc.active = active;
    await doc.save();
    return plano(doc);
  }

  async eliminar(id: string): Promise<void> {
    if (!idValido(id)) return;
    await this.model.deleteOne({ _id: oid(id) }).exec();
  }
}
