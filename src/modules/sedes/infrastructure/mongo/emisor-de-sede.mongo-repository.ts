import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { DatosEmisor } from '../../../einvoicing/domain/emisor-fiscal';
import {
  FiscalEmitter,
  FiscalEmitterDocument,
} from '../../../einvoicing/infrastructure/schemas/fiscal-emitter.schema';
import { EmisorDuplicadoError } from '../../domain/sede';
import type {
  EmisorDeSede,
  EmisorDeSedeRepository,
} from '../../domain/repositories/emisor-de-sede.repository';

function aEmisor(doc: FiscalEmitterDocument): EmisorDeSede {
  const { _id, ...resto } = doc.toObject() as unknown as Record<string, unknown> & { _id: unknown };
  return { ...resto, id: String(_id) } as unknown as EmisorDeSede;
}

/** Emisor fiscal que la sede mantiene al día, sobre Mongo (`fiscal_emitters`). */
@Injectable()
export class EmisorDeSedeMongoRepository implements EmisorDeSedeRepository {
  constructor(@InjectModel(FiscalEmitter.name) private readonly emisores: Model<FiscalEmitterDocument>) {}

  async buscarPorId(id: string): Promise<EmisorDeSede | null> {
    const doc = await this.emisores.findById(id).exec();
    return doc ? aEmisor(doc) : null;
  }

  async buscarPorNit(nitNorm: string): Promise<EmisorDeSede | null> {
    const doc = await this.emisores.findOne({ nitNorm }).exec();
    return doc ? aEmisor(doc) : null;
  }

  async crear(datos: DatosEmisor): Promise<EmisorDeSede> {
    try {
      return aEmisor(await this.emisores.create(datos));
    } catch (err) {
      if ((err as { code?: number })?.code === 11000) throw new EmisorDuplicadoError();
      throw err;
    }
  }

  async actualizarDatos(
    id: string,
    nitNorm: string,
    poner: Partial<DatosEmisor>,
    quitar: readonly string[],
  ): Promise<void> {
    const unset = Object.fromEntries(quitar.map((c) => [c, '']));
    await this.emisores
      .updateOne(
        { _id: id, nitNorm },
        { ...(Object.keys(poner).length ? { $set: poner } : {}), ...(quitar.length ? { $unset: unset } : {}) },
      )
      .exec();
  }
}
