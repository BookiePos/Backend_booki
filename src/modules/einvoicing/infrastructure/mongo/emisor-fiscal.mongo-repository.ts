import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { DatosEmisor } from '../../domain/emisor-fiscal';
import type { EmisorFiscalData, EmisorFiscalRepository } from '../../domain/repositories/emisor-fiscal.repository';
import { FiscalEmitter, type FiscalEmitterDocument } from '../schemas/fiscal-emitter.schema';
import { aPlano, idValido, oid } from './plano';

const SELECT_SECRETOS = '+facturaPin +nominaPin +certPasswordCifrada';

const plano = (doc: FiscalEmitterDocument): EmisorFiscalData => aPlano<EmisorFiscalData>(doc);

/** Emisores fiscales sobre Mongo (`fiscal_emitters`). */
@Injectable()
export class EmisorFiscalMongoRepository implements EmisorFiscalRepository {
  constructor(@InjectModel(FiscalEmitter.name) private readonly model: Model<FiscalEmitterDocument>) {}

  async buscarPorId(id: string, opciones: { conSecretos?: boolean } = {}): Promise<EmisorFiscalData | null> {
    if (!idValido(id)) return null;
    const consulta = this.model.findById(oid(id));
    const doc = await (opciones.conSecretos ? consulta.select(SELECT_SECRETOS) : consulta).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorNit(nitNorm: string): Promise<EmisorFiscalData | null> {
    const doc = await this.model.findOne({ nitNorm }).exec();
    return doc ? plano(doc) : null;
  }

  async crear(datos: DatosEmisor): Promise<EmisorFiscalData> {
    return plano(await this.model.create(datos));
  }

  async actualizar(id: string, poner: Record<string, unknown>, quitar: readonly string[] = []): Promise<void> {
    const cambios: Record<string, unknown> = {};
    if (Object.keys(poner).length > 0) cambios.$set = poner;
    if (quitar.length > 0) cambios.$unset = Object.fromEntries(quitar.map((c) => [c, '']));
    if (Object.keys(cambios).length === 0) return;
    await this.model.updateOne({ _id: id }, cambios).exec();
  }

  async marcarSetAprobado(id: string, poner: Record<string, unknown>): Promise<void> {
    await this.model.updateOne({ _id: oid(id), tipoAmbiente: '2' }, { $set: poner }).exec();
  }

  contarQueEmiten(): Promise<number> {
    return this.model
      .countDocuments({
        $or: [{ habilitado: true }, { facturaTestSetId: { $exists: true, $nin: [null, ''] } }],
      })
      .exec();
  }

  async reemplazarCertificado(
    id: string,
    certPathAnterior: string | null,
    poner: Record<string, unknown>,
    quitar: readonly string[],
  ): Promise<boolean> {
    const res = await this.model
      .updateOne(
        { _id: id, certPath: certPathAnterior },
        {
          $set: poner,
          ...(quitar.length > 0 ? { $unset: Object.fromEntries(quitar.map((c) => [c, 1])) } : {}),
        },
      )
      .exec();
    return !!res.matchedCount;
  }

  async certPathDe(id: string): Promise<string | undefined> {
    const actual = await this.model.findById(id).select('certPath').exec();
    return actual?.certPath;
  }

  async marcarAvisoCertificado(id: string, aviso: string | null, ahora: Date): Promise<void> {
    await this.model
      .updateOne(
        { _id: id },
        aviso ? { $set: { certAviso: aviso, certAvisoAt: ahora } } : { $unset: { certAviso: 1, certAvisoAt: 1 } },
      )
      .exec();
  }

  async listarConCertificado(): Promise<Pick<EmisorFiscalData, 'id' | 'certVenceAt' | 'certAviso'>[]> {
    const emisores = await this.model
      .find({ certPath: { $exists: true, $ne: null } })
      .select('_id certVenceAt certAviso')
      .exec();
    return emisores.map((e) => ({ id: String(e._id), certVenceAt: e.certVenceAt, certAviso: e.certAviso }));
  }
}
