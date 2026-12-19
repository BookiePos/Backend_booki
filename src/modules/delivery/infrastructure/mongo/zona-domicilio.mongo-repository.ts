import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { ZonaDomicilioRepository } from '../../domain/repositories/zona-domicilio.repository';
import type {
  CambiosZonaDomicilio,
  NuevaZonaDomicilio,
  ZonaDomicilioData,
} from '../../domain/zona-domicilio';
import { DeliveryZone, DeliveryZoneDocument } from '../schemas/delivery-zone.schema';
import { aPlano, idValido, oid } from './plano';

const plano = (doc: DeliveryZoneDocument): ZonaDomicilioData => aPlano<ZonaDomicilioData>(doc);

/** Zonas de domicilio sobre Mongo. */
@Injectable()
export class ZonaDomicilioMongoRepository implements ZonaDomicilioRepository {
  constructor(@InjectModel(DeliveryZone.name) private readonly model: Model<DeliveryZoneDocument>) {}

  async listarDeSede(sedeId: string, soloActivas: boolean): Promise<ZonaDomicilioData[]> {
    // `sedeId` es Mixed en el esquema: se filtra con ObjectId, como se guarda.
    const filtro: Record<string, unknown> = { sedeId: oid(sedeId) };
    if (soloActivas) filtro.active = true;
    const docs = await this.model.find(filtro).sort({ fee: 1, name: 1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<ZonaDomicilioData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nueva: NuevaZonaDomicilio): Promise<ZonaDomicilioData> {
    const doc = await this.model.create({ ...nueva, sedeId: oid(nueva.sedeId) } as never);
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosZonaDomicilio): Promise<ZonaDomicilioData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    if (cambios.name !== undefined) doc.name = cambios.name;
    if (cambios.fee !== undefined) doc.fee = cambios.fee;
    if (cambios.active !== undefined) doc.active = cambios.active;
    await doc.save();
    return plano(doc);
  }
}
