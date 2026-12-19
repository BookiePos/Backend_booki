import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { NotaSinReferenciaData } from '../../domain/nota-sin-referencia';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import type {
  CambiosNotaSinReferencia,
  NotaSinReferenciaRepository,
  NuevaNotaSinReferencia,
} from '../../domain/repositories/nota-sin-referencia.repository';
import { NotaSinReferencia, NotaSinReferenciaDocument } from '../schemas/nota-sin-referencia.schema';
import { aPlano, conObjectIds, esClaveDuplicada, idValido, oid } from './plano';

const plano = (doc: NotaSinReferenciaDocument): NotaSinReferenciaData => aPlano<NotaSinReferenciaData>(doc);

/** Descuentos sin referencia sobre Mongo. La llave de idempotencia es un índice único. */
@Injectable()
export class NotaSinReferenciaMongoRepository implements NotaSinReferenciaRepository {
  constructor(@InjectModel(NotaSinReferencia.name) private readonly notas: Model<NotaSinReferenciaDocument>) {}

  async crear(datos: NuevaNotaSinReferencia): Promise<NotaSinReferenciaData> {
    try {
      const doc = await this.notas.create(conObjectIds(datos, ['sedeId', 'customerId', 'asignaciones.saleId']) as never);
      return plano(doc);
    } catch (err) {
      if (esClaveDuplicada(err)) throw new ClaveDuplicadaError('llave_de_nota');
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<NotaSinReferenciaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.notas.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorLlave(llave: string): Promise<NotaSinReferenciaData | null> {
    const doc = await this.notas.findOne({ idempotencyKey: llave }).exec();
    return doc ? plano(doc) : null;
  }

  async listarDeSede(sedeId: string, limite: number): Promise<NotaSinReferenciaData[]> {
    const docs = await this.notas.find({ sedeId: oid(sedeId) }).sort({ createdAt: -1 }).limit(limite).exec();
    return docs.map(plano);
  }

  async listarConAsignacionA(ventaId: string): Promise<NotaSinReferenciaData[]> {
    const docs = await this.notas.find({ 'asignaciones.saleId': oid(ventaId) }).exec();
    return docs.map(plano);
  }

  async actualizar(id: string, cambios: CambiosNotaSinReferencia): Promise<void> {
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    for (const [campo, valor] of Object.entries(cambios)) {
      if (valor === undefined) unset[campo] = '';
      else if (campo === 'asignaciones') {
        set[campo] = (valor as NonNullable<CambiosNotaSinReferencia['asignaciones']>).map((a) => ({
          ...a,
          saleId: oid(a.saleId),
        }));
      } else set[campo] = valor;
    }
    await this.notas
      .updateOne(
        { _id: oid(id) },
        { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      )
      .exec();
  }

  async tomarTurno(id: string, hasta: Date, ahora: Date): Promise<NotaSinReferenciaData | null> {
    const doc = await this.notas
      .findOneAndUpdate(
        {
          _id: oid(id),
          estado: { $ne: 'completa' },
          $or: [{ procesandoHasta: null }, { procesandoHasta: { $lt: ahora } }],
        },
        { $set: { procesandoHasta: hasta } },
        { new: true },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async soltarTurno(id: string, turno: Date): Promise<void> {
    await this.notas.updateOne({ _id: oid(id), procesandoHasta: turno }, { $set: { procesandoHasta: null } }).exec();
  }

  async listarVaradas(antesDe: Date, ahora: Date, limite: number): Promise<NotaSinReferenciaData[]> {
    const docs = await this.notas
      .find({
        estado: 'en_curso',
        createdAt: { $lt: antesDe },
        $or: [{ procesandoHasta: null }, { procesandoHasta: { $lt: ahora } }],
      })
      .sort({ createdAt: 1 })
      .limit(limite)
      .exec();
    return docs.map(plano);
  }

  async eliminar(id: string): Promise<void> {
    await this.notas.deleteOne({ _id: oid(id) }).exec();
  }
}
