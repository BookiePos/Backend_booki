import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { MovimientoRepository } from '../../domain/repositories/movimiento.repository';
import type { UnidadDeTrabajo } from '../../domain/repositories/unidad-de-trabajo';
import type {
  FiltroSede,
  MovimientoData,
  NuevoMovimiento,
  ResumenMuestra,
} from '../../domain/existencias';
import { StockMovement, StockMovementDocument } from '../schemas/stock-movement.schema';
import { sedeMatch } from './filtro-sede';
import { aPlano, oid } from './plano';
import { sesionDe } from './sesion';

const REFS = ['productId', 'sedeId', 'lotId'] as const;
const plano = (doc: StockMovementDocument): MovimientoData => aPlano<MovimientoData>(doc, REFS);

/** Kardex sobre Mongo. Las consultas son las que tenía `StockService`. */
@Injectable()
export class MovimientoMongoRepository implements MovimientoRepository {
  constructor(@InjectModel(StockMovement.name) private readonly movimientos: Model<StockMovementDocument>) {}

  async registrar(
    lineas: NuevoMovimiento[],
    opciones: { unidad?: UnidadDeTrabajo; ordenado?: boolean } = {},
  ): Promise<MovimientoData[]> {
    const docs = await this.movimientos.create(
      lineas.map((l) => ({
        ...l,
        productId: oid(l.productId),
        sedeId: oid(l.sedeId),
        lotId: l.lotId ? oid(l.lotId) : undefined,
      })),
      {
        session: sesionDe(opciones.unidad),
        ...(opciones.ordenado ? { ordered: true } : {}),
      },
    );
    return docs.map(plano);
  }

  async resumenDeMuestra(
    productoId: string,
    sedeId: string,
    unidad?: UnidadDeTrabajo,
  ): Promise<ResumenMuestra | null> {
    const [resumen] = await this.movimientos
      .aggregate<ResumenMuestra>([
        { $match: { productId: oid(productoId), sedeId: oid(sedeId), type: 'sample' } },
        {
          $group: {
            _id: null,
            sembrado: { $sum: { $cond: [{ $gt: ['$delta', 0] }, '$delta', 0] } },
            bajas: { $sum: { $cond: [{ $lt: ['$delta', 0] }, 1, 0] } },
          },
        },
      ])
      .session(sesionDe(unidad) ?? null)
      .exec();
    return resumen ?? null;
  }

  async notasDeSalidasDeProduccion(loteId: string): Promise<(string | undefined)[]> {
    const docs = await this.movimientos
      .find({ lotId: oid(loteId), type: 'production_out' })
      .select('note')
      .exec();
    return docs.map((m) => m.note);
  }

  async tieneHistoriaReal(productoId: string): Promise<boolean> {
    const real = await this.movimientos
      .exists({ productId: oid(productoId), type: { $nin: ['sample', 'sale', 'sale_void'] } })
      .exec();
    return Boolean(real);
  }

  async listarPaginado(
    filtro: FiltroSede & { productoId?: string; type?: string },
    pagina: number,
    limite: number,
  ): Promise<{ total: number; rows: MovimientoData[] }> {
    const query: Record<string, unknown> = { ...sedeMatch(filtro) };
    if (filtro.productoId) query.productId = oid(filtro.productoId);
    if (filtro.type) query.type = filtro.type;
    const [total, docs] = await Promise.all([
      this.movimientos.countDocuments(query).exec(),
      this.movimientos
        .find(query)
        .sort({ createdAt: -1 })
        .skip((pagina - 1) * limite)
        .limit(limite)
        .exec(),
    ]);
    return { total, rows: docs.map(plano) };
  }

  async listarMermas(
    filtro: FiltroSede & { desde?: Date; hasta?: Date; tope: number },
  ): Promise<MovimientoData[]> {
    const query: Record<string, unknown> = { type: 'waste', ...sedeMatch(filtro) };
    const rango: Record<string, Date> = {};
    if (filtro.desde) rango.$gte = filtro.desde;
    if (filtro.hasta) rango.$lte = filtro.hasta;
    if (Object.keys(rango).length > 0) query.createdAt = rango;
    const docs = await this.movimientos.find(query).sort({ createdAt: -1 }).limit(filtro.tope).exec();
    return docs.map(plano);
  }

  async eliminarDeProducto(productoId: string, unidad?: UnidadDeTrabajo): Promise<void> {
    await this.movimientos
      .deleteMany({ productId: oid(productoId) })
      .session(sesionDe(unidad) ?? null)
      .exec();
  }
}
