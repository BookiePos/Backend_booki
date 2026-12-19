import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { LoteRepository } from '../../domain/repositories/lote.repository';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import type {
  EstadoVencimiento,
  FiltroSede,
  LoteData,
  NuevoLote,
  ResumenLotes,
} from '../../domain/existencias';
import { StockLot, StockLotDocument } from '../schemas/stock-lot.schema';
import { sedeMatch } from './filtro-sede';
import { aPlano, oid } from './plano';
import { sesionDe } from './sesion';

const REFS = ['productId', 'sedeId', 'supplierId'] as const;
const plano = (doc: StockLotDocument): LoteData => aPlano<LoteData>(doc, REFS);

/** Lotes sobre Mongo. Las consultas son las que tenía `StockService`. */
@Injectable()
export class LoteMongoRepository implements LoteRepository {
  constructor(@InjectModel(StockLot.name) private readonly lotes: Model<StockLotDocument>) {}

  async crear(datos: NuevoLote, unidad?: UnidadDeTrabajo): Promise<LoteData> {
    const [doc] = await this.lotes.create(
      [
        {
          ...datos,
          productId: oid(datos.productId),
          sedeId: oid(datos.sedeId),
          supplierId: datos.supplierId ? oid(datos.supplierId) : undefined,
          expiresAt: datos.expiresAt ?? undefined,
        },
      ],
      { session: sesionDe(unidad) },
    );
    return plano(doc!);
  }

  async buscarPorIds(ids: string[]): Promise<LoteData[]> {
    const validos = ids.filter((id) => Types.ObjectId.isValid(id));
    if (validos.length === 0) return [];
    const docs = await this.lotes.find({ _id: { $in: validos.map(oid) } }).exec();
    return docs.map(plano);
  }

  async sumarAExistente(
    clave: { productoId: string; sedeId: string; lotCode: string; expiresAt: Date | null },
    qty: number,
    unidad?: UnidadDeTrabajo,
  ): Promise<LoteData | null> {
    const doc = await this.lotes
      .findOneAndUpdate(
        {
          productId: oid(clave.productoId),
          sedeId: oid(clave.sedeId),
          lotCode: clave.lotCode,
          expiresAt: clave.expiresAt,
        },
        { $inc: { qty, initialQty: qty } },
        { new: true, session: sesionDe(unidad) },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async buscarDeProductoEnSede(
    id: string,
    productoId: string,
    sedeId: string,
    unidad?: UnidadDeTrabajo,
  ): Promise<LoteData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.lotes
      .findOne({ _id: oid(id), productId: oid(productoId), sedeId: oid(sedeId) })
      .session(sesionDe(unidad) ?? null)
      .exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorCodigo(textoLiteral: string, sedeIds: readonly string[] | null, tope: number): Promise<LoteData[]> {
    // Texto literal escapado: sin escapar, `(a+)+$` era una regex con backtracking catastrófico.
    const literal = textoLiteral.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const filtro: Record<string, unknown> = { lotCode: { $regex: literal, $options: 'i' } };
    if (sedeIds) filtro.sedeId = { $in: sedeIds.map(oid) };
    const docs = await this.lotes.find(filtro).sort({ receivedAt: -1 }).limit(tope).exec();
    return docs.map(plano);
  }

  async buscarDeProductoPorCodigo(productoId: string, lotCode: string): Promise<LoteData[]> {
    const docs = await this.lotes.find({ productId: oid(productoId), lotCode }).exec();
    return docs.map(plano);
  }

  async listarAbiertos(productoId: string, sedeId: string, unidad?: UnidadDeTrabajo): Promise<LoteData[]> {
    const docs = await this.lotes
      .find({ productId: oid(productoId), sedeId: oid(sedeId), qty: { $gt: 0 } })
      .session(sesionDe(unidad) ?? null)
      .exec();
    return docs.map(plano);
  }

  async fijarCantidad(id: string, qty: number, unidad?: UnidadDeTrabajo): Promise<void> {
    // Lo mismo que hacía `lot.save()` tras `lot.qty -= take`: un `$set` de la cantidad.
    await this.lotes.updateOne({ _id: oid(id) }, { $set: { qty } }, { session: sesionDe(unidad) }).exec();
  }

  async devolver(id: string, qty: number, unidad?: UnidadDeTrabajo): Promise<void> {
    await this.lotes.updateOne({ _id: oid(id) }, { $inc: { qty } }, { session: sesionDe(unidad) }).exec();
  }

  async listarVigentes(filtro: FiltroSede & { productoId: string }): Promise<LoteData[]> {
    const docs = await this.lotes
      .find({ productId: oid(filtro.productoId), qty: { $gt: 0 }, ...sedeMatch(filtro) })
      .exec();
    return docs.map(plano);
  }

  async listarPorEstado(
    filtro: FiltroSede & {
      productoId?: string;
      estado?: EstadoVencimiento;
      ahora: Date;
      limite: Date;
      tope: number;
    },
  ): Promise<LoteData[]> {
    const query: Record<string, unknown> = { qty: { $gt: 0 }, ...sedeMatch(filtro) };
    if (filtro.productoId && Types.ObjectId.isValid(filtro.productoId)) {
      query.productId = oid(filtro.productoId);
    }
    if (filtro.estado === 'expired') {
      query.expiresAt = { $lt: filtro.ahora };
    } else if (filtro.estado === 'expiring') {
      query.expiresAt = { $gte: filtro.ahora, $lte: filtro.limite };
    } else if (filtro.estado === 'ok') {
      query.$or = [{ expiresAt: { $gt: filtro.limite } }, { expiresAt: null }];
    }
    const docs = await this.lotes.find(query).limit(filtro.tope).exec();
    return docs.map(plano);
  }

  async listarQueVencenAntesDe(filtro: FiltroSede & { limite: Date }): Promise<LoteData[]> {
    const docs = await this.lotes
      .find({ qty: { $gt: 0 }, expiresAt: { $lte: filtro.limite }, ...sedeMatch(filtro) })
      .sort({ expiresAt: 1 })
      .exec();
    return docs.map(plano);
  }

  async resumenPorProductoYSede(filtro: FiltroSede): Promise<ResumenLotes[]> {
    const filas = await this.lotes.aggregate<{
      _id: { productId: Types.ObjectId; sedeId: Types.ObjectId };
      lotCount: number;
      nextExpiresAt: Date | null;
      value: number;
    }>([
      { $match: { qty: { $gt: 0 }, ...sedeMatch(filtro) } },
      {
        $group: {
          _id: { productId: '$productId', sedeId: '$sedeId' },
          lotCount: { $sum: 1 },
          nextExpiresAt: { $min: '$expiresAt' },
          value: { $sum: { $multiply: ['$qty', '$unitCost'] } },
        },
      },
    ]);
    return filas.map((f) => ({
      productId: f._id.productId.toString(),
      sedeId: f._id.sedeId.toString(),
      lotCount: f.lotCount,
      nextExpiresAt: f.nextExpiresAt,
      value: f.value,
    }));
  }

  async reasignarProducto(origenId: string, destinoId: string, unidad?: UnidadDeTrabajo): Promise<number> {
    const res = await this.lotes
      .updateMany({ productId: oid(origenId) }, { $set: { productId: oid(destinoId) } }, { session: sesionDe(unidad) })
      .exec();
    return res.modifiedCount;
  }

  async eliminarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<void> {
    await this.lotes
      .deleteMany({ productId: oid(productoId) })
      .session(sesionDe(unidad) ?? null)
      .exec();
  }
}
