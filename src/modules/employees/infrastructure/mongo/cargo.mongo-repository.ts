import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CargoDuplicadoError, type CambiosCargo, type CargoData, type NuevoCargo } from '../../domain/empleado';
import type { CargoRepository } from '../../domain/repositories/cargo.repository';
import { Position, PositionDocument } from '../schemas/position.schema';
import { aPlano, aplicar, esClaveDuplicada, idValido, oid } from './plano';

const plano = (doc: PositionDocument): CargoData => aPlano<CargoData>(doc);

/** Cargos sobre Mongo (`positions`). El índice único es el nombre. */
@Injectable()
export class CargoMongoRepository implements CargoRepository {
  constructor(@InjectModel(Position.name) private readonly model: Model<PositionDocument>) {}

  async listar(incluirInactivos: boolean): Promise<CargoData[]> {
    const docs = await this.model.find(incluirInactivos ? {} : { active: true }).sort({ name: 1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<CargoData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nuevo: NuevoCargo): Promise<CargoData> {
    try {
      return plano(await this.model.create({ ...nuevo }));
    } catch (err) {
      if (esClaveDuplicada(err)) throw new CargoDuplicadoError();
      throw err;
    }
  }

  async actualizar(id: string, cambios: CambiosCargo): Promise<CargoData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    aplicar(doc, cambios);
    try {
      await doc.save();
    } catch (err) {
      if (esClaveDuplicada(err)) throw new CargoDuplicadoError();
      throw err;
    }
    return plano(doc);
  }

  async eliminar(id: string): Promise<void> {
    if (!idValido(id)) return;
    await this.model.deleteOne({ _id: oid(id) }).exec();
  }
}
