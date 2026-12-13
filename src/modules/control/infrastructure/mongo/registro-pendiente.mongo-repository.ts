import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { RegistroPendienteRecord } from '../../domain/business';
import { CONTROL_CONNECTION } from '../../domain/control.constants';
import type {
  AvisoPendiente,
  ConfirmacionPendiente,
  RegistroPendienteRepository,
} from '../../domain/repositories/registro-pendiente.repository';
import {
  RegistroPendiente,
  RegistroPendienteDocument,
} from '../schemas/registro-pendiente.schema';

function toRecord(doc: RegistroPendienteDocument): RegistroPendienteRecord {
  return {
    id: doc.id,
    email: doc.email,
    tipo: doc.tipo,
    tokenHash: doc.tokenHash,
    datos: doc.datos,
    passwordHash: doc.passwordHash,
    expiresAt: doc.expiresAt,
    ultimoEnvioAt: doc.ultimoEnvioAt,
    envios: doc.envios,
    envioDiaInicio: doc.envioDiaInicio,
    intentosFallidos: doc.intentosFallidos,
    consumiendoAt: doc.consumiendoAt,
  };
}

/**
 * Altas pendientes de confirmar el correo (base de control). Conserva los
 * candados: el índice único parcial por correo (un enlace vivo) y los
 * `findOneAndUpdate` condicionados al token y a la marca `consumiendoAt`.
 */
@Injectable()
export class RegistroPendienteMongoRepository
  implements RegistroPendienteRepository
{
  constructor(
    @InjectModel(RegistroPendiente.name, CONTROL_CONNECTION)
    private readonly pendientes: Model<RegistroPendienteDocument>,
  ) {}

  async findByEmail(email: string): Promise<RegistroPendienteRecord[]> {
    const docs = await this.pendientes.find({ email }).exec();
    return docs.map(toRecord);
  }

  async findConfirmacionVigente(
    email: string,
    ahora: Date,
  ): Promise<RegistroPendienteRecord | null> {
    const doc = await this.pendientes
      .findOne({ email, tipo: 'confirmacion', expiresAt: { $gt: ahora } })
      .exec();
    return doc ? toRecord(doc) : null;
  }

  async findConfirmacionPorToken(
    tokenHash: string,
    ahora: Date,
  ): Promise<RegistroPendienteRecord | null> {
    const doc = await this.pendientes
      .findOne({ tokenHash, tipo: 'confirmacion', expiresAt: { $gt: ahora } })
      .exec();
    return doc ? toRecord(doc) : null;
  }

  async upsertAviso(email: string, aviso: AvisoPendiente): Promise<void> {
    await this.pendientes
      .findOneAndUpdate(
        { email, tipo: 'aviso' },
        {
          $set: {
            ultimoEnvioAt: aviso.ultimoEnvioAt,
            envios: aviso.envios,
            envioDiaInicio: aviso.envioDiaInicio,
            expiresAt: aviso.expiresAt,
          },
        },
        { upsert: true },
      )
      .exec();
  }

  async reemplazarConfirmacion(
    email: string,
    datos: ConfirmacionPendiente,
  ): Promise<boolean> {
    try {
      await this.pendientes
        .findOneAndUpdate(
          { email, tipo: 'confirmacion' },
          {
            $set: {
              tokenHash: datos.tokenHash,
              datos: datos.datos,
              passwordHash: datos.passwordHash,
              expiresAt: datos.expiresAt,
              ultimoEnvioAt: datos.ultimoEnvioAt,
              envios: datos.envios,
              envioDiaInicio: datos.envioDiaInicio,
              intentosFallidos: 0,
            },
            $unset: { consumiendoAt: 1 },
          },
          { upsert: true },
        )
        .exec();
      return true;
    } catch (err) {
      // Otra solicitud del mismo correo ganó la carrera (índice único parcial).
      if ((err as { code?: number }).code === 11000) return false;
      throw err;
    }
  }

  async rotarToken(
    id: string,
    tokenHashActual: string,
    cambios: {
      tokenHash: string;
      ultimoEnvioAt: Date;
      envios: number;
      envioDiaInicio: Date;
    },
  ): Promise<boolean> {
    const actualizado = await this.pendientes
      .findOneAndUpdate(
        { _id: id, tokenHash: tokenHashActual },
        { $set: cambios },
      )
      .exec();
    return actualizado != null;
  }

  async registrarIntentoFallido(
    id: string,
    tokenHash: string,
  ): Promise<number | null> {
    const actualizado = await this.pendientes
      .findOneAndUpdate(
        { _id: id, tokenHash },
        { $inc: { intentosFallidos: 1 } },
        { new: true },
      )
      .exec();
    return actualizado ? (actualizado.intentosFallidos ?? 0) : null;
  }

  async eliminar(id: string, tokenHash: string): Promise<void> {
    await this.pendientes.deleteOne({ _id: id, tokenHash }).exec();
  }

  async reclamar(
    tokenHash: string,
    ahora: Date,
    venceAntesDe: Date,
  ): Promise<RegistroPendienteRecord | null> {
    const doc = await this.pendientes
      .findOneAndUpdate(
        {
          tokenHash,
          tipo: 'confirmacion',
          expiresAt: { $gt: ahora },
          $or: [
            { consumiendoAt: { $exists: false } },
            { consumiendoAt: null },
            { consumiendoAt: { $lt: venceAntesDe } },
          ],
        },
        { $set: { consumiendoAt: ahora } },
        { new: true },
      )
      .exec();
    return doc ? toRecord(doc) : null;
  }

  async soltar(id: string): Promise<void> {
    await this.pendientes
      .updateOne({ _id: id }, { $unset: { consumiendoAt: 1 } })
      .exec();
  }
}
