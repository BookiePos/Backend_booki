import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { ReclamoOfflineData } from '../../domain/offline-registros';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import type {
  NuevoReclamoOffline,
  ReclamoOfflineRepository,
} from '../../domain/repositories/reclamo-offline.repository';
import { OfflineSaleClaim, OfflineSaleClaimDocument } from '../schemas/offline-sale-claim.schema';
import { aPlano, esClaveDuplicada, oid } from './plano';

const plano = (doc: OfflineSaleClaimDocument): ReclamoOfflineData => aPlano<ReclamoOfflineData>(doc);

/**
 * Candados de las ventas offline sobre Mongo. El índice único
 * (sedeId, saleNumber) y la `_id` (el UUID) son los que impiden vender dos
 * veces el mismo consecutivo o el mismo cobro.
 */
@Injectable()
export class ReclamoOfflineMongoRepository implements ReclamoOfflineRepository {
  constructor(@InjectModel(OfflineSaleClaim.name) private readonly reclamos: Model<OfflineSaleClaimDocument>) {}

  async tomar(datos: NuevoReclamoOffline): Promise<void> {
    try {
      await this.reclamos.create({
        _id: datos.id,
        sedeId: oid(datos.sedeId),
        saleNumber: datos.saleNumber,
        reservationId: oid(datos.reservationId),
        userId: datos.userId,
        status: 'processing',
      });
    } catch (err) {
      if (!esClaveDuplicada(err)) throw err;
      // Choque por el consecutivo (otra venta lo usó) o por el UUID (otra petición en curso).
      throw new ClaveDuplicadaError(
        err.keyPattern && 'saleNumber' in err.keyPattern ? 'candado_offline_numero' : 'candado_offline_uuid',
      );
    }
  }

  async buscarPorId(id: string): Promise<ReclamoOfflineData | null> {
    const doc = await this.reclamos.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async listarHechosDeReservas(reservaIds: readonly string[]): Promise<ReclamoOfflineData[]> {
    const docs = await this.reclamos
      .find({ reservationId: { $in: reservaIds.map(oid) }, status: 'done' })
      .exec();
    return docs.map(plano);
  }

  async marcarHecho(id: string, ventaId: string): Promise<void> {
    await this.reclamos.updateOne({ _id: id }, { $set: { status: 'done', saleId: oid(ventaId) } }).exec();
  }

  async soltarEnProceso(id: string): Promise<void> {
    await this.reclamos.deleteOne({ _id: id, status: 'processing' }).exec();
  }

  async eliminar(id: string): Promise<void> {
    await this.reclamos.deleteOne({ _id: id }).exec();
  }
}
