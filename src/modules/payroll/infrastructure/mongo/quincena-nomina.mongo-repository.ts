import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { QuincenaDuplicadaError, type NuevaQuincena, type QuincenaData } from '../../domain/nomina';
import { INDICE_QUINCENA_VIVA } from '../../domain/payroll-quincena.indices';
import type { QuincenaNominaRepository } from '../../domain/repositories/quincena-nomina.repository';
import { esDuplicadoEn } from '../../../core-ledger/domain/journal-entry.indices';
import { PayrollQuincena, PayrollQuincenaDocument } from '../schemas/payroll-quincena.schema';
import { aPlano, conObjectIds, idValido, oid } from './plano';

const plano = (doc: PayrollQuincenaDocument): QuincenaData => aPlano<QuincenaData>(doc);

/**
 * Pagos de quincena sobre Mongo (`payroll_quincenas`). `sedeId` (y el de cada
 * línea) se guarda como ObjectId, `null` en la cobertura de toda la empresa.
 * El índice único parcial deja una sola quincena pagada por (mes, trabajador).
 */
@Injectable()
export class QuincenaNominaMongoRepository implements QuincenaNominaRepository {
  constructor(@InjectModel(PayrollQuincena.name) private readonly model: Model<PayrollQuincenaDocument>) {}

  async crear(nueva: NuevaQuincena): Promise<QuincenaData> {
    try {
      return plano(await this.model.create(conObjectIds({ ...nueva }, ['sedeId', 'lineas.sedeId'])));
    } catch (err) {
      // Dos pagos a la vez (doble clic): el índice deja pasar solo uno.
      if (esDuplicadoEn(err, INDICE_QUINCENA_VIVA)) throw new QuincenaDuplicadaError();
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<QuincenaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async listarPagadasConEmpleados(period: string, employeeIds: readonly string[]): Promise<QuincenaData[]> {
    const docs = await this.model
      .find({ period, estado: 'pagada', 'lineas.employeeId': { $in: [...employeeIds] } })
      .select('lineas.employeeId lineas.neto')
      .exec();
    return docs.map(plano);
  }

  async listarPagadasDeEmpleado(period: string, employeeId: string): Promise<QuincenaData[]> {
    const docs = await this.model.find({ period, estado: 'pagada', 'lineas.employeeId': employeeId }).lean().exec();
    return docs.map((d) => aPlano<QuincenaData>(d as unknown as Record<string, unknown>));
  }

  async listarPagadasDelPeriodo(period: string): Promise<QuincenaData[]> {
    const docs = await this.model
      .find({ period, estado: 'pagada' })
      .select('coverage sedeId lineas.employeeId lineas.employeeName')
      .exec();
    return docs.map(plano);
  }

  async listar(filtro: { period?: string; sedeIds?: readonly string[] | null }): Promise<QuincenaData[]> {
    const f: Record<string, unknown> = filtro.period ? { period: filtro.period } : {};
    if (filtro.sedeIds) {
      f.coverage = 'sede';
      f.sedeId = { $in: filtro.sedeIds.map(oid) };
    }
    const docs = await this.model.find(f).sort({ createdAt: -1 }).limit(50).exec();
    return docs.map(plano);
  }

  async eliminar(id: string): Promise<void> {
    if (!idValido(id)) return;
    await this.model.deleteOne({ _id: oid(id) }).exec();
  }

  async anular(
    id: string,
    anulacion: { anuladaPor?: string; anuladaEn: Date; motivoAnulacion?: string },
  ): Promise<QuincenaData | null> {
    return this.modificar(id, (doc) => {
      doc.estado = 'anulada';
      doc.anuladaPor = anulacion.anuladaPor;
      doc.anuladaEn = anulacion.anuladaEn;
      doc.motivoAnulacion = anulacion.motivoAnulacion;
    });
  }

  async restaurar(id: string): Promise<QuincenaData | null> {
    return this.modificar(id, (doc) => {
      doc.estado = 'pagada';
      doc.anuladaPor = undefined;
      doc.anuladaEn = undefined;
      doc.motivoAnulacion = undefined;
    });
  }

  private async modificar(id: string, cambiar: (doc: PayrollQuincenaDocument) => void): Promise<QuincenaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    cambiar(doc);
    await doc.save();
    return plano(doc);
  }
}
