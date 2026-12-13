import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ExistenciaRepository } from '../../domain/repositories/existencia.repository';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import type { ExistenciaData, FiltroSede } from '../../domain/existencias';
import { StockItem, StockItemDocument } from '../schemas/stock-item.schema';
import { sedeMatch } from './filtro-sede';
import { aPlano, oid } from './plano';
import { sesionDe } from './sesion';

const plano = (doc: StockItemDocument): ExistenciaData =>
  aPlano<ExistenciaData>(doc, ['productId', 'sedeId']);

/** Existencias sobre Mongo. Los `$inc` y el descuento condicional son los de `StockService`. */
@Injectable()
export class ExistenciaMongoRepository implements ExistenciaRepository {
  constructor(@InjectModel(StockItem.name) private readonly items: Model<StockItemDocument>) {}

  async buscar(productoId: string, sedeId: string, unidad?: UnidadDeTrabajo): Promise<ExistenciaData | null> {
    const doc = await this.items
      .findOne({ productId: oid(productoId), sedeId: oid(sedeId) })
      .session(sesionDe(unidad) ?? null)
      .exec();
    return doc ? plano(doc) : null;
  }

  async existe(productoId: string, sedeId: string): Promise<boolean> {
    const hay = await this.items.exists({ productId: oid(productoId), sedeId: oid(sedeId) }).exec();
    return Boolean(hay);
  }

  async sumar(productoId: string, sedeId: string, qty: number, unidad?: UnidadDeTrabajo): Promise<ExistenciaData> {
    const doc = await this.items
      .findOneAndUpdate(
        { productId: oid(productoId), sedeId: oid(sedeId) },
        { $inc: { qty } },
        { upsert: true, new: true, session: sesionDe(unidad) },
      )
      .exec();
    return plano(doc);
  }

  async descontarSiHay(
    productoId: string,
    sedeId: string,
    qty: number,
    unidad?: UnidadDeTrabajo,
  ): Promise<ExistenciaData | null> {
    // Decremento condicional: la condición y el descuento van en UNA operación.
    const doc = await this.items
      .findOneAndUpdate(
        { productId: oid(productoId), sedeId: oid(sedeId), qty: { $gte: qty } },
        { $inc: { qty: -qty } },
        { new: true, session: sesionDe(unidad) },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async crear(productoId: string, sedeId: string, qty: number, unidad?: UnidadDeTrabajo): Promise<ExistenciaData> {
    const [doc] = await this.items.create([{ productId: oid(productoId), sedeId: oid(sedeId), qty }], {
      session: sesionDe(unidad),
    });
    return plano(doc!);
  }

  async listar(filtro: FiltroSede): Promise<ExistenciaData[]> {
    const docs = await this.items
      .find(sedeMatch(filtro) ?? {})
      .sort({ updatedAt: -1 })
      .exec();
    return docs.map(plano);
  }

  async listarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<ExistenciaData[]> {
    const docs = await this.items
      .find({ productId: oid(productoId) })
      .session(sesionDe(unidad) ?? null)
      .exec();
    return docs.map(plano);
  }

  async ponerEnCero(id: string, unidad?: UnidadDeTrabajo): Promise<void> {
    await this.items.updateOne({ _id: oid(id) }, { $set: { qty: 0 } }, { session: sesionDe(unidad) }).exec();
  }

  async eliminarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<void> {
    await this.items
      .deleteMany({ productId: oid(productoId) })
      .session(sesionDe(unidad) ?? null)
      .exec();
  }

  async sumarPorProducto(productoIds: string[], filtro: FiltroSede): Promise<Map<string, number>> {
    if (productoIds.length === 0) return new Map();
    const filas = await this.items.aggregate<{ _id: Types.ObjectId; qty: number }>([
      {
        $match: {
          productId: { $in: productoIds.map(oid) },
          ...(sedeMatch(filtro) ?? {}),
        },
      },
      { $group: { _id: '$productId', qty: { $sum: '$qty' } } },
    ]);
    return new Map(filas.map((r) => [r._id.toString(), r.qty]));
  }
}
