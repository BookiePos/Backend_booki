import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { ReservaOfflineData } from '../../domain/offline-registros';
import type {
  NuevaReservaOffline,
  ReservaOfflineRepository,
} from '../../domain/repositories/reserva-offline.repository';
import {
  OfflineReservation,
  OfflineReservationDocument,
} from '../schemas/offline-reservation.schema';
import { aPlano, idValido, oid } from './plano';

const plano = (doc: OfflineReservationDocument): ReservaOfflineData => aPlano<ReservaOfflineData>(doc);

/** Reservas de consecutivos offline sobre Mongo. */
@Injectable()
export class ReservaOfflineMongoRepository implements ReservaOfflineRepository {
  constructor(
    @InjectModel(OfflineReservation.name) private readonly reservas: Model<OfflineReservationDocument>,
  ) {}

  async crear(datos: NuevaReservaOffline): Promise<ReservaOfflineData> {
    // Las referencias van como ObjectId, igual que antes del repositorio: las
    // consultas filtran con `oid(...)` y no dependen de que el esquema convierta.
    const doc = await this.reservas.create({
      ...datos,
      sedeId: oid(datos.sedeId),
      cajaSessionId: oid(datos.cajaSessionId),
    } as never);
    return plano(doc);
  }

  async buscar(id: string, sedeId: string): Promise<ReservaOfflineData | null> {
    if (!idValido(id)) return null;
    const doc = await this.reservas.findOne({ _id: oid(id), sedeId: oid(sedeId) }).exec();
    return doc ? plano(doc) : null;
  }

  async listarDeSede(sedeId: string, limite: number): Promise<ReservaOfflineData[]> {
    const docs = await this.reservas.find({ sedeId: oid(sedeId) }).sort({ createdAt: -1 }).limit(limite).exec();
    return docs.map(plano);
  }
}
