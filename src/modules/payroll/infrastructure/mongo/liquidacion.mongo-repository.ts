import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { LiquidacionAprobadaDuplicadaError, type LiquidacionData, type NuevaLiquidacion } from '../../domain/nomina';
import type { LiquidacionRepository } from '../../domain/repositories/liquidacion.repository';
import { PayrollLiquidacion, PayrollLiquidacionDocument } from '../schemas/payroll-liquidacion.schema';
import { aPlano, conObjectIds, esClaveDuplicada, idValido, oid } from './plano';

const plano = (doc: PayrollLiquidacionDocument): LiquidacionData => aPlano<LiquidacionData>(doc);

/**
 * Liquidaciones sobre Mongo (`payroll_liquidaciones`); `sedeId` se guarda como
 * ObjectId. El índice único parcial deja una sola aprobada por empleado.
 */
@Injectable()
export class LiquidacionMongoRepository implements LiquidacionRepository {
  constructor(@InjectModel(PayrollLiquidacion.name) private readonly model: Model<PayrollLiquidacionDocument>) {}

  async crear(nueva: NuevaLiquidacion): Promise<LiquidacionData> {
    return plano(await this.model.create(conObjectIds({ ...nueva }, ['sedeId'])));
  }

  async buscarPorId(id: string): Promise<LiquidacionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async listar(filtro: { employeeIds?: readonly string[] }): Promise<LiquidacionData[]> {
    const f: Record<string, unknown> = {};
    if (filtro.employeeIds) f.employeeId = { $in: [...filtro.employeeIds] };
    const docs = await this.model.find(f).sort({ createdAt: -1 }).limit(100).exec();
    return docs.map(plano);
  }

  async buscarAprobadaDe(employeeId: string): Promise<LiquidacionData | null> {
    const doc = await this.model.findOne({ employeeId, estado: 'aprobada' }).select('fechaRetiro').lean().exec();
    return doc ? aPlano<LiquidacionData>(doc as unknown as Record<string, unknown>) : null;
  }

  async buscarAprobadaConRetiroEntre(employeeId: string, desde: string, hasta: string): Promise<LiquidacionData | null> {
    const doc = await this.model
      .findOne({ employeeId, estado: 'aprobada', fechaRetiro: { $gte: desde, $lte: hasta } })
      .lean()
      .exec();
    return doc ? aPlano<LiquidacionData>(doc as unknown as Record<string, unknown>) : null;
  }

  async listarVigentesDelRetiro(desde: string, hasta: string): Promise<LiquidacionData[]> {
    const docs = await this.model
      .find({ fechaRetiro: { $gte: desde, $lte: hasta }, estado: { $in: ['borrador', 'aprobada'] } })
      .select('employeeId breakdown.rentaExenta25Indemnizacion')
      .lean()
      .exec();
    return docs.map((d) => aPlano<LiquidacionData>(d as unknown as Record<string, unknown>));
  }

  async aprobar(
    id: string,
    pago: { medio: string; fecha: string },
    aprobadaPor: string | undefined,
  ): Promise<LiquidacionData | null> {
    if (!idValido(id)) return null;
    try {
      const doc = await this.model
        .findOneAndUpdate(
          { _id: oid(id), estado: 'borrador' },
          { $set: { estado: 'aprobada', pago, aprobadaPor, aprobadaEn: new Date() } },
          { new: true },
        )
        .exec();
      return doc ? plano(doc) : null;
    } catch (err) {
      if (esClaveDuplicada(err)) throw new LiquidacionAprobadaDuplicadaError();
      throw err;
    }
  }

  async anular(id: string, anuladaPor: string | undefined): Promise<LiquidacionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model
      .findOneAndUpdate(
        { _id: oid(id), estado: { $ne: 'anulada' } },
        { $set: { estado: 'anulada', anuladaPor, anuladaEn: new Date() } },
        { new: true },
      )
      .exec();
    return doc ? plano(doc) : null;
  }
}
