import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  CajaYaAbiertaError,
  type CierreSesionCaja,
  type NuevaSesionCaja,
  type SesionCaja,
} from '../../domain/caja';
import type { SesionCajaRepository } from '../../domain/repositories/sesion-caja.repository';
import { CajaSession, CajaSessionDocument } from '../schemas/caja-session.schema';

function aSesion(doc: CajaSessionDocument): SesionCaja {
  const { _id, sedeId, ...resto } = doc.toObject() as unknown as Record<string, unknown> & {
    _id: Types.ObjectId;
    sedeId: Types.ObjectId;
  };
  const id = String(_id);
  return { ...resto, id, _id: id, sedeId: String(sedeId) } as unknown as SesionCaja;
}

const aObjectIds = (ids: readonly string[]) => ids.map((id) => new Types.ObjectId(id));

/**
 * Turnos de caja sobre Mongo (`caja_sessions`). El índice único parcial
 * (sedeId, status = open) es el que garantiza una sola caja abierta por sede.
 */
@Injectable()
export class SesionCajaMongoRepository implements SesionCajaRepository {
  constructor(@InjectModel(CajaSession.name) private readonly sessions: Model<CajaSessionDocument>) {}

  async buscarAbierta(sedeId: string): Promise<SesionCaja | null> {
    const doc = await this.sessions.findOne({ sedeId: new Types.ObjectId(sedeId), status: 'open' }).exec();
    return doc ? aSesion(doc) : null;
  }

  async buscarPorId(id: string): Promise<SesionCaja | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.sessions.findOne({ _id: new Types.ObjectId(id) }).exec();
    return doc ? aSesion(doc) : null;
  }

  async agregarNotaOffline(id: string, nota: string): Promise<void> {
    await this.sessions.updateOne({ _id: new Types.ObjectId(id) }, { $push: { offlineNotes: nota } }).exec();
  }

  async abrir(nueva: NuevaSesionCaja): Promise<SesionCaja> {
    try {
      const doc = await this.sessions.create({
        ...nueva,
        sedeId: new Types.ObjectId(nueva.sedeId),
        status: 'open',
      });
      return aSesion(doc);
    } catch {
      // Índice único parcial: dos aperturas concurrentes en la misma sede.
      throw new CajaYaAbiertaError();
    }
  }

  async cerrar(id: string, cierre: CierreSesionCaja): Promise<SesionCaja> {
    // Lo no informado (desglose, nota) no se escribe: el turno no lo tenía.
    const campos = Object.fromEntries(Object.entries({ ...cierre, status: 'closed' }).filter(([, v]) => v !== undefined));
    const doc = await this.sessions
      .findOneAndUpdate({ _id: new Types.ObjectId(id) }, { $set: campos }, { returnDocument: 'after' })
      .exec();
    if (!doc) throw new Error(`No existe el turno de caja ${id}`);
    return aSesion(doc);
  }

  async listarDelDia(
    sedeIds: readonly string[],
    rango: { desde: Date; hasta: Date },
    incluirAbiertas: boolean,
  ): Promise<SesionCaja[]> {
    const or: Record<string, unknown>[] = [{ openedAt: { $gte: rango.desde, $lt: rango.hasta } }];
    if (incluirAbiertas) or.push({ status: 'open' });
    const docs = await this.sessions
      .find({ sedeId: { $in: aObjectIds(sedeIds) }, $or: or })
      .sort({ openedAt: -1 })
      .exec();
    return docs.map(aSesion);
  }

  async listarAbiertas(sedeIds: readonly string[] | null): Promise<SesionCaja[]> {
    const filter: Record<string, unknown> = { status: 'open' };
    if (sedeIds) filter.sedeId = { $in: aObjectIds(sedeIds) };
    const docs = await this.sessions.find(filter).sort({ openedAt: 1 }).exec();
    return docs.map(aSesion);
  }

  async listarCerradas(
    rango: { desde: Date; hasta: Date },
    sedeIds: readonly string[] | null,
  ): Promise<SesionCaja[]> {
    const filter: Record<string, unknown> = {
      status: 'closed',
      closedAt: { $gte: rango.desde, $lte: rango.hasta },
    };
    if (sedeIds) filter.sedeId = { $in: aObjectIds(sedeIds) };
    const docs = await this.sessions.find(filter).sort({ closedAt: -1 }).exec();
    return docs.map(aSesion);
  }

  async historial(sedeId: string, pagina: number, limite: number): Promise<{ total: number; rows: SesionCaja[] }> {
    const filter = { sedeId: new Types.ObjectId(sedeId) };
    const [total, rows] = await Promise.all([
      this.sessions.countDocuments(filter).exec(),
      this.sessions
        .find(filter)
        .sort({ openedAt: -1 })
        .skip((pagina - 1) * limite)
        .limit(limite)
        .exec(),
    ]);
    return { total, rows: rows.map(aSesion) };
  }
}
