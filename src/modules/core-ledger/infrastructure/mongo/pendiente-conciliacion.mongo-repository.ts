import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { PendienteConciliacion } from '../../domain/asiento';
import type { FalloDelLibro, OperacionConciliacion } from '../../domain/conciliacion';
import type { PendienteConciliacionRepository } from '../../domain/repositories/pendiente-conciliacion.repository';
import { LedgerPendiente, LedgerPendienteDocument } from '../schemas/ledger-pendiente.schema';

function aPendiente(doc: LedgerPendienteDocument): PendienteConciliacion {
  const { _id, ...resto } = doc.toObject() as unknown as Record<string, unknown> & { _id: Types.ObjectId };
  const id = String(_id);
  return { ...resto, id, _id: id } as unknown as PendienteConciliacion;
}

/** Pendientes de conciliación sobre Mongo (`ledger_conciliacion_pendientes`). */
@Injectable()
export class PendienteConciliacionMongoRepository implements PendienteConciliacionRepository {
  constructor(@InjectModel(LedgerPendiente.name) private readonly pendientes: Model<LedgerPendienteDocument>) {}

  async anotarFallo(fallo: FalloDelLibro, cuando: Date): Promise<void> {
    await this.pendientes
      .findOneAndUpdate(
        {
          sourceType: fallo.sourceType,
          sourceId: fallo.sourceId,
          operacion: fallo.operacion,
          resuelto: false,
        },
        {
          $set: { error: fallo.error.slice(0, 500), ultimoFallo: cuando },
          $inc: { intentos: 1 },
        },
        { upsert: true, setDefaultsOnInsert: false },
      )
      .exec();
  }

  contarAbiertos(): Promise<number> {
    return this.pendientes.countDocuments({ resuelto: false }).exec();
  }

  async listarAbiertos(limit: number): Promise<PendienteConciliacion[]> {
    const docs = await this.pendientes.find({ resuelto: false }).sort({ ultimoFallo: -1 }).limit(limit).exec();
    return docs.map(aPendiente);
  }

  async paginaDeAbiertos(despuesDeId: string | null, tamano: number): Promise<PendienteConciliacion[]> {
    const docs = await this.pendientes
      .find(despuesDeId ? { resuelto: false, _id: { $gt: new Types.ObjectId(despuesDeId) } } : { resuelto: false })
      .sort({ _id: 1 })
      .limit(tamano)
      .exec();
    return docs.map(aPendiente);
  }

  async resolver(
    sourceType: string,
    sourceId: string,
    operacion: OperacionConciliacion,
    cuando: Date,
  ): Promise<void> {
    await this.pendientes
      .updateMany(
        { sourceType, sourceId, operacion, resuelto: false },
        { $set: { resuelto: true, resueltoEn: cuando } },
      )
      .exec();
  }
}
