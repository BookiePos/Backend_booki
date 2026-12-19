import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  EmpleadoDuplicadoError,
  type CambiosEmpleado,
  type EmpleadoData,
  type EmpleadoResumen,
} from '../../domain/empleado';
import type { EmpleadoRepository } from '../../domain/repositories/empleado.repository';
import { Employee, EmployeeDocument } from '../schemas/employee.schema';
import { aPlano, aplicar, esClaveDuplicada, idValido, oid } from './plano';

/**
 * Quién entra en la corrida de un periodo: activos con salario y retirados cuyo
 * retiro cae en el mes. Un activo con retiro anterior al periodo ya no se nomina
 * (quedó activo por error). Exportado para probar su semántica.
 */
export function filtroNominables(periodo: { desde: string; hasta: string }): Record<string, unknown> {
  return {
    salary: { $gt: 0 },
    $or: [
      { status: 'activo', terminationDate: { $not: { $lt: periodo.desde } } },
      { status: 'retirado', terminationDate: { $gte: periodo.desde, $lte: periodo.hasta } },
    ],
  };
}

/** Referencias que el servicio guardaba como ObjectId. */
const REFS = ['positionId', 'sedeId'] as const;

const plano = (doc: EmployeeDocument): EmpleadoData => aPlano<EmpleadoData>(doc);

/** Empleados sobre Mongo (`employees`). El índice único es (docType, docNumber). */
@Injectable()
export class EmpleadoMongoRepository implements EmpleadoRepository {
  constructor(@InjectModel(Employee.name) private readonly model: Model<EmployeeDocument>) {}

  async listar(sedeIds: readonly string[] | null): Promise<EmpleadoData[]> {
    const filtro = sedeIds ? { sedeId: { $in: sedeIds.map(oid) } } : {};
    const docs = await this.model.find(filtro).sort({ lastName: 1, firstName: 1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<EmpleadoData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorIds(ids: readonly string[]): Promise<EmpleadoData[]> {
    const validos = ids.filter(idValido);
    if (validos.length === 0) return [];
    const docs = await this.model.find({ _id: { $in: validos.map(oid) } }).exec();
    return docs.map(plano);
  }

  async listarNominables(periodo: { desde: string; hasta: string }, sedeId?: string): Promise<EmpleadoData[]> {
    const filtro = filtroNominables(periodo);
    if (sedeId) filtro.sedeId = oid(sedeId);
    const docs = await this.model.find(filtro).sort({ lastName: 1, firstName: 1 }).exec();
    return docs.map(plano);
  }

  async listarIdsDeSedes(sedeIds: readonly string[]): Promise<string[]> {
    const docs = await this.model
      .find({ sedeId: { $in: sedeIds.map(oid) } })
      .select('_id')
      .exec();
    return docs.map((e) => String(e._id));
  }

  async marcarRetiro(id: string, fechaRetiro: string): Promise<void> {
    await this.model
      .updateOne({ _id: oid(id) }, { $set: { terminationDate: fechaRetiro, status: 'retirado' } })
      .exec();
  }

  async listarActivosDeSede(sedeId: string): Promise<EmpleadoData[]> {
    const docs = await this.model
      .find({ sedeId: oid(sedeId), status: 'activo' })
      .sort({ lastName: 1, firstName: 1 })
      .exec();
    return docs.map(plano);
  }

  async listarActivosResumen(): Promise<EmpleadoResumen[]> {
    const docs = await this.model
      .find({ status: 'activo' })
      .select('firstName lastName docNumber')
      .sort({ firstName: 1, lastName: 1 })
      .exec();
    return docs.map((e) => ({
      _id: String(e._id),
      firstName: e.firstName,
      lastName: e.lastName,
      docNumber: e.docNumber,
    }));
  }

  async crear(cambios: CambiosEmpleado): Promise<EmpleadoData> {
    const doc = new this.model();
    aplicar(doc, cambios, REFS);
    await this.guardar(doc);
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosEmpleado): Promise<EmpleadoData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    aplicar(doc, cambios, REFS);
    await this.guardar(doc);
    return plano(doc);
  }

  async eliminar(id: string): Promise<void> {
    if (!idValido(id)) return;
    await this.model.deleteOne({ _id: oid(id) }).exec();
  }

  private async guardar(doc: EmployeeDocument): Promise<void> {
    try {
      await doc.save();
    } catch (err) {
      if (esClaveDuplicada(err)) throw new EmpleadoDuplicadoError(doc.docType, doc.docNumber);
      throw err;
    }
  }
}
