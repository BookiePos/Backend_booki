import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { NuevaVersionParametro, ParametroVersion } from '../../domain/parameter';
import type { ParametroRepository } from '../../domain/repositories/parametro.repository';
import { Parameter, ParameterDocument } from '../schemas/parameter.schema';

/** Global = `sedeId` nulo o ausente (las versiones viejas no lo tienen). */
const GLOBAL = { $or: [{ sedeId: null }, { sedeId: { $exists: false } }] };

function aVersion(d: ParameterDocument): ParametroVersion {
  return {
    id: String(d._id),
    key: d.key,
    label: d.label,
    group: d.group,
    valueType: d.valueType,
    value: d.value,
    sedeId: d.sedeId ?? null,
    unit: d.unit,
    effectiveFrom: d.effectiveFrom,
    note: d.note,
    system: d.system,
    createdByEmail: d.createdByEmail,
  };
}

/** Parámetros sobre Mongo (`core_parameters`). Mismas consultas que tenía `ParamsService`. */
@Injectable()
export class ParametroMongoRepository implements ParametroRepository {
  constructor(@InjectModel(Parameter.name) private readonly params: Model<ParameterDocument>) {}

  async descartarIndiceLegado(): Promise<void> {
    try {
      const indexes = await this.params.collection.indexes();
      if (indexes.some((i) => i.name === 'key_1_effectiveFrom_1')) {
        await this.params.collection.dropIndex('key_1_effectiveFrom_1');
      }
    } catch {
      // Colección aún sin crear o índice ausente: nada que migrar.
    }
  }

  async clavesDeSistema(): Promise<string[]> {
    return (await this.params.distinct('key', { system: true })) as string[];
  }

  async insertarSemillas(filas: NuevaVersionParametro[]): Promise<void> {
    await this.params.insertMany(filas);
  }

  async listarGlobales(): Promise<ParametroVersion[]> {
    const docs = await this.params.find(GLOBAL).sort({ key: 1, effectiveFrom: -1 }).exec();
    return docs.map(aVersion);
  }

  async buscarVigente(key: string, hasta: string, sedeId: string | null): Promise<ParametroVersion | null> {
    const doc = await this.params
      .findOne({
        key,
        effectiveFrom: { $lte: hasta },
        ...(sedeId === null ? GLOBAL : { sedeId }),
      })
      .sort({ effectiveFrom: -1 })
      .exec();
    return doc ? aVersion(doc) : null;
  }

  async existeClave(key: string): Promise<boolean> {
    return (await this.params.exists({ key }).exec()) !== null;
  }

  async existeVigencia(key: string, fecha: string): Promise<boolean> {
    return (await this.params.exists({ key, effectiveFrom: fecha }).exec()) !== null;
  }

  async ultimaVersion(key: string): Promise<ParametroVersion | null> {
    const doc = await this.params.findOne({ key }).sort({ effectiveFrom: -1 }).exec();
    return doc ? aVersion(doc) : null;
  }

  async crear(version: NuevaVersionParametro): Promise<void> {
    await this.params.create(version);
  }
}
