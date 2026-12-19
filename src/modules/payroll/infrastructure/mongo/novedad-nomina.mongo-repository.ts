import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { FiltroNovedades, NovedadData, NuevaNovedad } from '../../domain/nomina';
import type { NovedadNominaRepository } from '../../domain/repositories/novedad-nomina.repository';
import { PayrollNovedad, PayrollNovedadDocument } from '../schemas/payroll-novedad.schema';
import { aPlano, conObjectIds, idValido, oid } from './plano';

const plano = (doc: PayrollNovedadDocument): NovedadData => aPlano<NovedadData>(doc);

/** Novedades sobre Mongo (`payroll_novedades`); `sedeId` se guarda como ObjectId. */
@Injectable()
export class NovedadNominaMongoRepository implements NovedadNominaRepository {
  constructor(@InjectModel(PayrollNovedad.name) private readonly model: Model<PayrollNovedadDocument>) {}

  async crear(nueva: NuevaNovedad): Promise<NovedadData> {
    return plano(await this.model.create(conObjectIds({ ...nueva }, ['sedeId'])));
  }

  async buscarPorId(id: string): Promise<NovedadData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async listar(filtro: FiltroNovedades): Promise<NovedadData[]> {
    const f: Record<string, unknown> = {};
    if (filtro.employeeIds) f.employeeId = { $in: [...filtro.employeeIds] };
    if (filtro.fechaInicioHasta) f.fechaInicio = { $lte: filtro.fechaInicioHasta };
    if (filtro.fechaFinDesde) f.fechaFin = { $gte: filtro.fechaFinDesde };
    const docs = await this.model.find(f).sort({ fechaInicio: -1 }).limit(200).exec();
    return docs.map(plano);
  }

  async listarActivasQueTocan(employeeIds: readonly string[], desde: string, hasta: string): Promise<NovedadData[]> {
    const docs = await this.model
      .find({ employeeId: { $in: [...employeeIds] }, estado: 'activa', fechaInicio: { $lte: hasta }, fechaFin: { $gte: desde } })
      .exec();
    return docs.map(plano);
  }

  async listarVacaciones(employeeId: string, desde: string, hasta: string): Promise<NovedadData[]> {
    const docs = await this.model
      .find({ employeeId, estado: 'activa', tipo: 'vacaciones', fechaInicio: { $gte: desde, $lte: hasta } })
      .exec();
    return docs.map(plano);
  }

  async buscarCruce(employeeId: string, desde: string, hasta: string): Promise<NovedadData | null> {
    const doc = await this.model
      .findOne({ employeeId, estado: 'activa', fechaInicio: { $lte: hasta }, fechaFin: { $gte: desde } })
      .exec();
    return doc ? plano(doc) : null;
  }

  async listarCruzadasSalvo(id: string, employeeId: string, desde: string, hasta: string): Promise<NovedadData[]> {
    const docs = await this.model
      .find({
        employeeId,
        estado: 'activa',
        _id: { $ne: oid(id) },
        fechaInicio: { $lte: hasta },
        fechaFin: { $gte: desde },
      })
      .exec();
    return docs.map(plano);
  }

  async eliminar(id: string): Promise<void> {
    if (!idValido(id)) return;
    await this.model.deleteOne({ _id: oid(id) }).exec();
  }

  async anular(id: string, anuladaPor: string | undefined): Promise<NovedadData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model
      .findOneAndUpdate(
        { _id: oid(id), estado: 'activa' },
        { $set: { estado: 'anulada', anuladaPor, anuladaEn: new Date() } },
        { new: true },
      )
      .exec();
    return doc ? plano(doc) : null;
  }
}
