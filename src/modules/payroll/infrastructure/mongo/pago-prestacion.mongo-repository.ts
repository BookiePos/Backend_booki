import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  PagoPrestacionDuplicadoError,
  type FiltroPagosPrestaciones,
  type NuevoPagoPrestacion,
  type PagoPrestacionData,
} from '../../domain/nomina';
import type { TipoPrestacion } from '../../domain/pago-prestacion';
import type { PagoPrestacionRepository } from '../../domain/repositories/pago-prestacion.repository';
import { PayrollPagoPrestacion, PayrollPagoPrestacionDocument } from '../schemas/payroll-pago-prestacion.schema';
import { aPlano, conObjectIds, esClaveDuplicada, idValido, oid } from './plano';

const plano = (doc: PayrollPagoPrestacionDocument): PagoPrestacionData => aPlano<PagoPrestacionData>(doc);
const llano = (obj: unknown): PagoPrestacionData => aPlano<PagoPrestacionData>(obj as Record<string, unknown>);

/**
 * Pagos de prestaciones sobre Mongo (`payroll_pagos_prestaciones`); `sedeId` se
 * guarda como ObjectId. El índice único parcial deja un pago vivo por
 * (trabajador, prestación, tramo).
 */
@Injectable()
export class PagoPrestacionMongoRepository implements PagoPrestacionRepository {
  constructor(
    @InjectModel(PayrollPagoPrestacion.name) private readonly model: Model<PayrollPagoPrestacionDocument>,
  ) {}

  async crear(nuevo: NuevoPagoPrestacion): Promise<PagoPrestacionData> {
    try {
      return plano(await this.model.create(conObjectIds({ ...nuevo }, ['sedeId'])));
    } catch (err) {
      if (esClaveDuplicada(err)) throw new PagoPrestacionDuplicadoError();
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<PagoPrestacionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).lean().exec();
    return doc ? llano(doc) : null;
  }

  async buscarVivo(employeeId: string, tipo: TipoPrestacion, desde: string, hasta: string): Promise<PagoPrestacionData | null> {
    const doc = await this.model
      .findOne({ employeeId, tipo, estado: 'registrado', periodoDesde: desde, periodoHasta: hasta })
      .lean()
      .exec();
    return doc ? llano(doc) : null;
  }

  async buscarCruzado(employeeId: string, tipo: TipoPrestacion, desde: string, hasta: string): Promise<PagoPrestacionData | null> {
    const doc = await this.model
      .findOne({ employeeId, tipo, estado: 'registrado', periodoDesde: { $lte: hasta }, periodoHasta: { $gte: desde } })
      .lean()
      .exec();
    return doc ? llano(doc) : null;
  }

  async listarRegistradosPagadosEntre(desde: string, hasta: string): Promise<PagoPrestacionData[]> {
    const docs = await this.model.find({ estado: 'registrado', 'pago.fecha': { $gte: desde, $lte: hasta } }).lean().exec();
    return docs.map(llano);
  }

  async listar(filtro: FiltroPagosPrestaciones): Promise<PagoPrestacionData[]> {
    const f: Record<string, unknown> = {};
    if (filtro.employeeIds) f.employeeId = { $in: [...filtro.employeeIds] };
    if (filtro.anio) f['pago.fecha'] = { $gte: `${filtro.anio}-01-01`, $lte: `${filtro.anio}-12-31` };
    if (!filtro.incluirAnulados) f.estado = 'registrado';
    const docs = await this.model.find(f).sort({ 'pago.fecha': -1, createdAt: -1 }).limit(300).lean().exec();
    return docs.map(llano);
  }

  async anular(
    id: string,
    anulacion: { anuladoPor?: string; anuladoEn: Date; motivoAnulacion?: string },
  ): Promise<PagoPrestacionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model
      .findOneAndUpdate(
        { _id: oid(id), estado: 'registrado' },
        {
          $set: {
            estado: 'anulado',
            anuladoPor: anulacion.anuladoPor,
            anuladoEn: anulacion.anuladoEn,
            ...(anulacion.motivoAnulacion ? { motivoAnulacion: anulacion.motivoAnulacion } : {}),
          },
        },
        { new: true },
      )
      .lean()
      .exec();
    return doc ? llano(doc) : null;
  }
}
