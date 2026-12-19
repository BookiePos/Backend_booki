import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { ParametrosNominaData } from '../../domain/nomina';
import type { PayrollSettingsData } from '../../domain/payroll.constants';
import type { ParametrosNominaRepository } from '../../domain/repositories/parametros-nomina.repository';
import { PayrollSettings, PayrollSettingsDocument } from '../schemas/payroll-settings.schema';
import { aPlano, idValido } from './plano';

const plano = (doc: PayrollSettingsDocument): ParametrosNominaData => aPlano<ParametrosNominaData>(doc);

/** Parámetros de nómina sobre Mongo (`payroll_settings`, un documento por empresa). */
@Injectable()
export class ParametrosNominaMongoRepository implements ParametrosNominaRepository {
  constructor(@InjectModel(PayrollSettings.name) private readonly model: Model<PayrollSettingsDocument>) {}

  async obtener(): Promise<ParametrosNominaData | null> {
    const doc = await this.model.findOne().exec();
    return doc ? plano(doc) : null;
  }

  async crear(datos: PayrollSettingsData): Promise<ParametrosNominaData> {
    return plano(await this.model.create({ ...datos }));
  }

  async actualizar(id: string, cambios: Partial<PayrollSettingsData>): Promise<ParametrosNominaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    // Como `Object.assign(doc, cambios)`: cada clave pasa por el setter del esquema (`undefined` quita el campo).
    for (const [campo, valor] of Object.entries(cambios)) doc.set(campo, valor);
    await doc.save();
    return plano(doc);
  }
}
