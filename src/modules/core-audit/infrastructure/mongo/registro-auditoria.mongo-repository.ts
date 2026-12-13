import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { FiltroAuditoria, NuevoRegistroAuditoria, RegistroAuditoria } from '../../domain/audit-log';
import type { RegistroAuditoriaRepository } from '../../domain/repositories/registro-auditoria.repository';
import { AuditLog, AuditLogDocument } from '../schemas/audit-log.schema';

function aRegistro(d: AuditLogDocument): RegistroAuditoria {
  const { _id, ...resto } = d.toObject() as unknown as Record<string, unknown> & { _id: Types.ObjectId };
  const id = String(_id);
  return { ...resto, id, _id: id } as unknown as RegistroAuditoria;
}

/**
 * Auditoría sobre Mongo (`core_audit_logs`). Solo expone `create` y lecturas del
 * modelo: el registro es de solo-agregar.
 */
@Injectable()
export class RegistroAuditoriaMongoRepository implements RegistroAuditoriaRepository {
  constructor(@InjectModel(AuditLog.name) private readonly logs: Model<AuditLogDocument>) {}

  async registrar(registro: NuevoRegistroAuditoria): Promise<void> {
    await this.logs.create(registro);
  }

  async listar(filtro: FiltroAuditoria): Promise<RegistroAuditoria[]> {
    const filter: Record<string, unknown> = {};
    if (filtro.userEmail) filter.userEmail = filtro.userEmail;
    if (filtro.module) filter.module = filtro.module;
    if (filtro.method) filter.method = filtro.method;
    if (filtro.desde || filtro.hasta) {
      const range: Record<string, Date> = {};
      if (filtro.desde) range.$gte = filtro.desde;
      if (filtro.hasta) range.$lte = filtro.hasta;
      filter.at = range;
    }
    const docs = await this.logs.find(filter).sort({ at: -1 }).limit(filtro.limit).exec();
    return docs.map(aRegistro);
  }

  async modulos(): Promise<string[]> {
    const values = await this.logs.distinct('module').exec();
    return (values as string[]).filter(Boolean).sort();
  }
}
