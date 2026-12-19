import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  CambiosDeduccion,
  DeduccionData,
  FiltroDeducciones,
  NuevaDeduccion,
  NuevoArrastre,
} from '../../domain/nomina';
import { INDICE_ARRASTRE_VIVO } from '../../domain/payroll-deduction.indices';
import type { DeduccionNominaRepository } from '../../domain/repositories/deduccion-nomina.repository';
import { esDuplicadoEn } from '../../../core-ledger/domain/journal-entry.indices';
import { PayrollDeduction, PayrollDeductionDocument } from '../schemas/payroll-deduction.schema';
import { aPlano, aplicar, conObjectIds, idValido, oid } from './plano';

const plano = (doc: PayrollDeductionDocument): DeduccionData => aPlano<DeduccionData>(doc);

/**
 * Deducciones sobre Mongo (`payroll_deductions`). `sedeId` y `appliedRunId` se
 * guardan como ObjectId (el esquema los deja Mixed y no convierte cadenas).
 */
@Injectable()
export class DeduccionNominaMongoRepository implements DeduccionNominaRepository {
  constructor(@InjectModel(PayrollDeduction.name) private readonly model: Model<PayrollDeductionDocument>) {}

  async crear(nueva: NuevaDeduccion): Promise<DeduccionData> {
    return plano(await this.model.create(conObjectIds({ ...nueva }, ['sedeId'])));
  }

  async buscarPorId(id: string): Promise<DeduccionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async listar(filtro: FiltroDeducciones): Promise<DeduccionData[]> {
    const f: Record<string, unknown> = {};
    if (filtro.sedeIds) f.sedeId = { $in: filtro.sedeIds.map(oid) };
    if (filtro.employeeId) f.employeeId = filtro.employeeId;
    if (filtro.status) f.status = filtro.status;
    const docs = await this.model.find(f).sort({ createdAt: -1 }).exec();
    return docs.map(plano);
  }

  async actualizar(id: string, cambios: CambiosDeduccion): Promise<DeduccionData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    aplicar(doc, cambios);
    await doc.save();
    return plano(doc);
  }

  async listarAprobadasDe(employeeIds: readonly string[]): Promise<DeduccionData[]> {
    const docs = await this.model.find({ employeeId: { $in: [...employeeIds] }, status: 'approved' }).exec();
    return docs.map(plano);
  }

  async listarDeEmpleadoEnCorridas(employeeId: string, corridaIds: readonly string[]): Promise<DeduccionData[]> {
    if (corridaIds.length === 0) return [];
    // `appliedRunId` se guarda como ObjectId (el esquema lo deja Mixed): se filtra igual.
    const docs = await this.model
      .find({ employeeId, appliedRunId: { $in: corridaIds.map(oid) } })
      .lean()
      .exec();
    return docs.map((d) => aPlano<DeduccionData>(d as unknown as Record<string, unknown>));
  }

  async listarAplicadasDe(corridaId: string): Promise<DeduccionData[]> {
    const docs = await this.model
      .find({ appliedRunId: oid(corridaId), status: 'applied' })
      .select('amount source')
      .exec();
    return docs.map(plano);
  }

  async aplicarACorrida(ids: readonly string[], corridaId: string, period: string): Promise<number> {
    const res = await this.model
      .updateMany(
        { _id: { $in: ids.map(oid) }, status: 'approved' },
        { $set: { status: 'applied', appliedRunId: oid(corridaId), appliedPeriod: period } },
      )
      .exec();
    return res.matchedCount;
  }

  async soltarDeCorrida(corridaId: string): Promise<void> {
    await this.model
      .updateMany(
        { appliedRunId: oid(corridaId) },
        { $set: { status: 'approved' }, $unset: { appliedRunId: '', appliedPeriod: '' } },
      )
      .exec();
  }

  async buscarAplicadaDeVenta(ventaId: string): Promise<DeduccionData | null> {
    const doc = await this.model.findOne({ source: 'sale', sourceId: ventaId, status: 'applied' }).exec();
    return doc ? plano(doc) : null;
  }

  async cancelarDeVenta(ventaId: string): Promise<void> {
    await this.model
      .updateMany(
        { source: 'sale', sourceId: ventaId, status: { $in: ['pending', 'approved'] } },
        { $set: { status: 'cancelled' } },
      )
      .exec();
  }

  async restaurarDeVenta(ventaId: string): Promise<void> {
    await this.model
      .updateMany({ source: 'sale', sourceId: ventaId, status: 'cancelled' }, { $set: { status: 'pending' } })
      .exec();
  }

  async crearArrastreSiNoExiste(nuevo: NuevoArrastre): Promise<boolean> {
    try {
      await this.model
        .updateOne(
          // Los anulados ya no tienen `sourceId` (ver anularArrastres).
          { source: 'arrastre', sourceId: nuevo.corridaId, employeeId: nuevo.employeeId },
          {
            $setOnInsert: {
              employeeName: nuevo.employeeName,
              docNumber: nuevo.docNumber,
              sedeId: nuevo.sedeId ? oid(nuevo.sedeId) : undefined,
              concept: nuevo.concept,
              amount: nuevo.amount,
              date: nuevo.date,
              status: 'approved',
              note: nuevo.note,
              createdByEmail: nuevo.createdByEmail,
            },
          },
          { upsert: true },
        )
        .exec();
      return true;
    } catch (err) {
      if (esDuplicadoEn(err, INDICE_ARRASTRE_VIVO)) return false;
      throw err;
    }
  }

  async buscarArrastreAplicado(corridaId: string): Promise<DeduccionData | null> {
    const doc = await this.model.findOne({ source: 'arrastre', sourceId: corridaId, status: 'applied' }).exec();
    return doc ? plano(doc) : null;
  }

  async anularArrastres(corridaId: string): Promise<void> {
    await this.model
      .updateMany(
        { source: 'arrastre', sourceId: corridaId, status: { $in: ['pending', 'approved'] } },
        // Sale del índice único: un nuevo cierre puede crear el vigente.
        { $set: { status: 'cancelled' }, $rename: { sourceId: 'sourceIdAnulado' } },
      )
      .exec();
  }
}
