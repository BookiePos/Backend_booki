import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { MetadatosImpuesto, NuevaTarifaImpuesto, TarifaImpuesto } from '../../domain/tax-rate';
import type { TarifaImpuestoRepository } from '../../domain/repositories/tarifa-impuesto.repository';
import { TaxRate, TaxRateDocument } from '../schemas/tax-rate.schema';

const MONGO_DUPLICATE_KEY = 11000;

function aTarifa(d: TaxRateDocument): TarifaImpuesto {
  return {
    id: String(d._id),
    code: d.code,
    name: d.name,
    kind: d.kind,
    rate: d.rate,
    basis: d.basis,
    effectiveFrom: d.effectiveFrom,
    active: d.active,
    system: d.system,
    note: d.note,
    createdByEmail: d.createdByEmail,
  };
}

/** Impuestos sobre Mongo (`core_tax_rates`). Mismas consultas que tenía `TaxService`. */
@Injectable()
export class TarifaImpuestoMongoRepository implements TarifaImpuestoRepository {
  constructor(@InjectModel(TaxRate.name) private readonly taxes: Model<TaxRateDocument>) {}

  async codigosDeSistema(): Promise<string[]> {
    return this.taxes.distinct('code', { system: true }).exec();
  }

  async insertarSemillas(filas: NuevaTarifaImpuesto[]): Promise<void> {
    try {
      await this.taxes.insertMany(filas, { ordered: false });
    } catch (err) {
      if ((err as { code?: number }).code !== MONGO_DUPLICATE_KEY) throw err;
    }
  }

  async listar(): Promise<TarifaImpuesto[]> {
    const docs = await this.taxes.find().sort({ code: 1, effectiveFrom: -1 }).exec();
    return docs.map(aTarifa);
  }

  async buscarVigente(code: string, hasta: string): Promise<TarifaImpuesto | null> {
    const doc = await this.taxes
      .findOne({ code, effectiveFrom: { $lte: hasta } })
      .sort({ effectiveFrom: -1 })
      .exec();
    return doc ? aTarifa(doc) : null;
  }

  async existeCodigo(code: string): Promise<boolean> {
    return (await this.taxes.exists({ code }).exec()) !== null;
  }

  async existeVigencia(code: string, fecha: string): Promise<boolean> {
    return (await this.taxes.exists({ code, effectiveFrom: fecha }).exec()) !== null;
  }

  async ultimaVersion(code: string): Promise<TarifaImpuesto | null> {
    const doc = await this.taxes.findOne({ code }).sort({ effectiveFrom: -1 }).exec();
    return doc ? aTarifa(doc) : null;
  }

  async crear(tarifa: NuevaTarifaImpuesto): Promise<void> {
    await this.taxes.create(tarifa);
  }

  async actualizarMetadatos(code: string, cambios: MetadatosImpuesto): Promise<number> {
    const res = await this.taxes.updateMany({ code }, { $set: cambios }).exec();
    return res.matchedCount;
  }
}
