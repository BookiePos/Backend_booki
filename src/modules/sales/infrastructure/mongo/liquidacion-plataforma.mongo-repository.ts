import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { LiquidacionPlataformaData } from '../../domain/liquidacion-plataforma';
import type { PlatformCode } from '../../domain/platform-orders';
import type {
  LiquidacionPlataformaRepository,
  NuevaLiquidacionPlataforma,
  TotalLiquidadoPorPlataforma,
} from '../../domain/repositories/liquidacion-plataforma.repository';
import {
  PlatformSettlement,
  PlatformSettlementDocument,
} from '../schemas/platform-settlement.schema';
import { aPlano, conObjectIds, idValido, oid } from './plano';

const plano = (doc: PlatformSettlementDocument): LiquidacionPlataformaData =>
  aPlano<LiquidacionPlataformaData>(doc);

/** Liquidaciones de plataforma sobre Mongo. Las consultas son las de `PlatformSettlementsService`. */
@Injectable()
export class LiquidacionPlataformaMongoRepository implements LiquidacionPlataformaRepository {
  constructor(
    @InjectModel(PlatformSettlement.name) private readonly liquidaciones: Model<PlatformSettlementDocument>,
  ) {}

  async crear(datos: NuevaLiquidacionPlataforma): Promise<LiquidacionPlataformaData> {
    const doc = await this.liquidaciones.create(conObjectIds(datos, ['sedeId', 'saleIds']) as never);
    return plano(doc);
  }

  async buscarPorId(id: string): Promise<LiquidacionPlataformaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.liquidaciones.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async listar(filtro: { sedeId: string; platform?: PlatformCode }): Promise<LiquidacionPlataformaData[]> {
    const docs = await this.liquidaciones
      .find({ sedeId: oid(filtro.sedeId), ...(filtro.platform ? { platform: filtro.platform } : {}) })
      .sort({ date: -1, createdAt: -1 })
      .limit(100)
      .exec();
    return docs.map(plano);
  }

  async tomarParaAnular(id: string, porEmail: string, en: Date): Promise<LiquidacionPlataformaData | null> {
    const doc = await this.liquidaciones
      .findOneAndUpdate(
        { _id: oid(id), status: { $in: ['active', 'voiding'] } },
        { $set: { status: 'voiding', voidedByEmail: porEmail, voidedAt: en } },
        { new: true },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async marcarAnulando(id: string): Promise<void> {
    await this.liquidaciones.updateOne({ _id: oid(id) }, { $set: { status: 'voiding' } }).exec();
  }

  async marcarAnulada(id: string): Promise<LiquidacionPlataformaData | null> {
    const doc = await this.liquidaciones
      .findOneAndUpdate({ _id: oid(id) }, { $set: { status: 'void' } }, { new: true })
      .exec();
    return doc ? plano(doc) : null;
  }

  async eliminar(id: string): Promise<void> {
    await this.liquidaciones.deleteOne({ _id: oid(id) }).exec();
  }

  async totalesPorPlataforma(
    sedeId: string,
    rango: { desde?: string; hasta?: string },
  ): Promise<TotalLiquidadoPorPlataforma[]> {
    const filas = await this.liquidaciones
      .aggregate<{
        _id: PlatformCode;
        settlements: number;
        received: number;
        commission: number;
        commissionIva: number;
        retenciones: number;
        ajustePrecio: number;
      }>([
        {
          $match: {
            sedeId: oid(sedeId),
            status: 'active',
            ...(rango.desde || rango.hasta
              ? {
                  date: {
                    ...(rango.desde ? { $gte: rango.desde } : {}),
                    ...(rango.hasta ? { $lte: rango.hasta } : {}),
                  },
                }
              : {}),
          },
        },
        {
          $group: {
            _id: '$platform',
            settlements: { $sum: 1 },
            received: { $sum: '$received' },
            commission: { $sum: '$commission' },
            commissionIva: { $sum: '$commissionIva' },
            retenciones: { $sum: { $add: ['$retefuente', '$reteIca', '$reteIva'] } },
            ajustePrecio: { $sum: '$ajustePrecio' },
          },
        },
      ])
      .exec();
    return filas.map(({ _id, ...resto }) => ({ platform: _id, ...resto }));
  }
}
