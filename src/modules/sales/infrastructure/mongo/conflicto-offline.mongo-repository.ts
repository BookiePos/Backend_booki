import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { ConflictoOfflineData } from '../../domain/offline-registros';
import type {
  ConflictoOfflineRepository,
  DatosConflictoOffline,
} from '../../domain/repositories/conflicto-offline.repository';
import { OfflineConflictDocument, OfflineConflictRecord } from '../schemas/offline-conflict.schema';
import { aPlano, oid } from './plano';

const plano = (doc: OfflineConflictDocument): ConflictoOfflineData => aPlano<ConflictoOfflineData>(doc);

/** Bandeja de conflictos offline sobre Mongo. */
@Injectable()
export class ConflictoOfflineMongoRepository implements ConflictoOfflineRepository {
  constructor(
    @InjectModel(OfflineConflictRecord.name) private readonly conflictos: Model<OfflineConflictDocument>,
  ) {}

  async buscarPorId(id: string): Promise<ConflictoOfflineData | null> {
    const doc = await this.conflictos.findOne({ _id: id }).exec();
    return doc ? plano(doc) : null;
  }

  async buscarAbierto(id: string): Promise<ConflictoOfflineData | null> {
    const doc = await this.conflictos.findOne({ _id: id, status: 'abierto' }).exec();
    return doc ? plano(doc) : null;
  }

  async listarAbiertos(sedeId: string, limite: number): Promise<ConflictoOfflineData[]> {
    const docs = await this.conflictos
      .find({ sedeId: oid(sedeId), status: 'abierto' })
      .sort({ updatedAt: -1 })
      .limit(limite)
      .exec();
    return docs.map(plano);
  }

  async guardarAbierto(id: string, datos: DatosConflictoOffline): Promise<void> {
    await this.conflictos
      .updateOne(
        { _id: id },
        { $set: { ...datos, sedeId: oid(datos.sedeId), status: 'abierto' } },
        { upsert: true },
      )
      .exec();
  }

  async resolver(id: string, ventaId: string, userId: string, en: Date): Promise<void> {
    await this.conflictos
      .updateOne(
        { _id: id },
        { $set: { status: 'resuelto', saleId: oid(ventaId), resolvedById: userId, resolvedAt: en } },
      )
      .exec();
  }
}
