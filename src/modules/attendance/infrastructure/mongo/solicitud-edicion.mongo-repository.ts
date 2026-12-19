import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  FiltroSolicitudesEdicion,
  NuevaSolicitudEdicion,
  ResolucionSolicitud,
  SolicitudEdicionData,
} from '../../domain/asistencia';
import type { SolicitudEdicionRepository } from '../../domain/repositories/solicitud-edicion.repository';
import {
  AttendanceEditRequest,
  AttendanceEditRequestDocument,
} from '../schemas/attendance-edit-request.schema';
import { aPlano, idValido, oid } from './plano';

const plano = (doc: AttendanceEditRequestDocument): SolicitudEdicionData => aPlano<SolicitudEdicionData>(doc);

/** Solicitudes de edición sobre Mongo (`attendance_edit_requests`); `sedeId` va como ObjectId. */
@Injectable()
export class SolicitudEdicionMongoRepository implements SolicitudEdicionRepository {
  constructor(
    @InjectModel(AttendanceEditRequest.name) private readonly model: Model<AttendanceEditRequestDocument>,
  ) {}

  async buscarPendiente(sedeId: string, employeeId: string, workDate: string): Promise<SolicitudEdicionData | null> {
    const doc = await this.model.findOne({ sedeId: oid(sedeId), employeeId, workDate, status: 'pending' }).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorId(id: string): Promise<SolicitudEdicionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nueva: NuevaSolicitudEdicion): Promise<SolicitudEdicionData> {
    return plano(await this.model.create({ ...nueva, sedeId: oid(nueva.sedeId) }));
  }

  async listar(filtro: FiltroSolicitudesEdicion): Promise<SolicitudEdicionData[]> {
    const f: Record<string, unknown> = {};
    if (filtro.sedeId) f.sedeId = oid(filtro.sedeId);
    else if (filtro.sedeIds) f.sedeId = { $in: filtro.sedeIds.map(oid) };
    if (filtro.status) f.status = filtro.status;
    const docs = await this.model.find(f).sort({ createdAt: -1 }).exec();
    return docs.map(plano);
  }

  async resolver(id: string, resolucion: ResolucionSolicitud): Promise<SolicitudEdicionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    doc.status = resolucion.status;
    doc.resolvedByEmail = resolucion.resolvedByEmail;
    doc.resolutionNote = resolucion.resolutionNote;
    await doc.save();
    return plano(doc);
  }
}
