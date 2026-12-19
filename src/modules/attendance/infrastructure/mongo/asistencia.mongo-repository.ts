import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  AsistenciaData,
  ClaveAsistencia,
  FiltroResumenAsistencia,
  ResumenAsistencia,
  TurnoAsistencia,
  ValoresAsistencia,
} from '../../domain/asistencia';
import type { AsistenciaRepository } from '../../domain/repositories/asistencia.repository';
import { AttendanceRecord, AttendanceRecordDocument } from '../schemas/attendance-record.schema';
import { aPlano, oid } from './plano';

const plano = (doc: AttendanceRecordDocument): AsistenciaData => aPlano<AsistenciaData>(doc);

interface FilaResumen {
  _id: { employeeId: string; sedeId: Types.ObjectId };
  employeeName: string;
  hours: number;
  days: number;
}

/**
 * Asistencia sobre Mongo (`attendance_records`). `sedeId` se guarda y se filtra
 * como ObjectId (el esquema lo deja Mixed y no convierte cadenas): el upsert
 * toma el valor del filtro, así que el filtro lleva el ObjectId.
 */
@Injectable()
export class AsistenciaMongoRepository implements AsistenciaRepository {
  constructor(@InjectModel(AttendanceRecord.name) private readonly model: Model<AttendanceRecordDocument>) {}

  async listarDelDia(sedeId: string, workDate: string): Promise<AsistenciaData[]> {
    const docs = await this.model.find({ sedeId: oid(sedeId), workDate }).sort({ employeeName: 1 }).exec();
    return docs.map(plano);
  }

  async buscar(clave: ClaveAsistencia): Promise<AsistenciaData | null> {
    const doc = await this.model
      .findOne({ sedeId: oid(clave.sedeId), employeeId: clave.employeeId, workDate: clave.workDate })
      .exec();
    return doc ? plano(doc) : null;
  }

  async fijar(clave: ClaveAsistencia, valores: ValoresAsistencia): Promise<AsistenciaData> {
    const doc = await this.model
      .findOneAndUpdate(
        { sedeId: oid(clave.sedeId), employeeId: clave.employeeId, workDate: clave.workDate },
        { $set: { ...valores } },
        { upsert: true, new: true },
      )
      .exec();
    return plano(doc);
  }

  async resumir(filtro: FiltroResumenAsistencia): Promise<ResumenAsistencia[]> {
    const match: Record<string, unknown> = {
      workDate: { $gte: filtro.desde, $lte: filtro.hasta },
      hours: { $gt: 0 },
    };
    if (filtro.sedeId) match.sedeId = oid(filtro.sedeId);
    else if (filtro.sedeIds) match.sedeId = { $in: filtro.sedeIds.map(oid) };

    const filas = await this.model.aggregate<FilaResumen>([
      { $match: match },
      {
        $group: {
          _id: { employeeId: '$employeeId', sedeId: '$sedeId' },
          employeeName: { $last: '$employeeName' },
          hours: { $sum: '$hours' },
          days: { $sum: 1 },
        },
      },
      { $sort: { employeeName: 1 } },
    ]);
    return filas.map((f) => ({
      employeeId: f._id.employeeId,
      sedeId: String(f._id.sedeId),
      employeeName: f.employeeName,
      hours: f.hours,
      days: f.days,
    }));
  }

  async listarTurnos(employeeIds: readonly string[], desde: string, hasta: string): Promise<TurnoAsistencia[]> {
    const docs = await this.model
      .find({ employeeId: { $in: [...employeeIds] }, workDate: { $gte: desde, $lte: hasta } })
      .select('employeeId workDate checkIn checkOut')
      .exec();
    return docs.map((r) => ({
      employeeId: r.employeeId,
      workDate: r.workDate,
      checkIn: r.checkIn,
      checkOut: r.checkOut,
    }));
  }
}
