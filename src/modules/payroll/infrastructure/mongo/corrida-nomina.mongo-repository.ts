import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  ColillaData,
  ColillasDeEmpleado,
  CorridaData,
  CorridaResumenData,
  FiltroColillasDeEmpleado,
  NuevaCorrida,
  PagoCorrida,
  TotalesCorrida,
} from '../../domain/nomina';
import type { CorridaNominaRepository } from '../../domain/repositories/corrida-nomina.repository';
import { PayrollRun, PayrollRunDocument } from '../schemas/payroll-run.schema';
import { aPlano, conObjectIds, idValido, oid } from './plano';

const plano = (doc: PayrollRunDocument): CorridaData => aPlano<CorridaData>(doc);
const resumen = (doc: PayrollRunDocument): CorridaResumenData => aPlano<CorridaResumenData>(doc);

/** Rutas que son referencias y el esquema deja Mixed: se guardan como ObjectId. */
const REFS = ['sedeId', 'slips.sedeId'] as const;

/**
 * Corridas de nómina sobre Mongo (`payroll_runs`). `sedeId` (y el de cada
 * colilla) se guarda como ObjectId, y `null` en las consolidadas: el índice
 * único (period, coverage, sedeId) las trata así.
 */
@Injectable()
export class CorridaNominaMongoRepository implements CorridaNominaRepository {
  constructor(@InjectModel(PayrollRun.name) private readonly model: Model<PayrollRunDocument>) {}

  async buscarPorId(id: string): Promise<CorridaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorPeriodoCobertura(period: string, coverage: string, sedeId: string | null): Promise<CorridaData | null> {
    const doc = await this.model.findOne({ period, coverage, sedeId: sedeId ? oid(sedeId) : null }).exec();
    return doc ? plano(doc) : null;
  }

  async listarBorradores(periodos: readonly string[]): Promise<CorridaResumenData[]> {
    const docs = await this.model
      .find({ period: { $in: [...periodos] }, status: 'borrador' })
      .select('_id period coverage sedeId')
      .exec();
    return docs.map(resumen);
  }

  async ultimaCerrada(): Promise<CorridaResumenData | null> {
    const doc = await this.model.findOne({ status: 'cerrada' }).sort({ period: -1 }).select('period').exec();
    return doc ? resumen(doc) : null;
  }

  async listarResumen(sedeIds: readonly string[] | null): Promise<CorridaResumenData[]> {
    const filtro = sedeIds ? { coverage: 'sede', sedeId: { $in: sedeIds.map(oid) } } : {};
    const docs = await this.model.find(filtro).select('-slips').sort({ createdAt: -1 }).limit(60).exec();
    return docs.map(resumen);
  }

  async listarParaResultados(): Promise<CorridaResumenData[]> {
    const docs = await this.model.find({}).select('period sedeId coverage status createdAt totals.costo').exec();
    return docs.map(resumen);
  }

  async ultimaDeAlcance(sedeIds: readonly string[] | null): Promise<CorridaResumenData | null> {
    const filtro: Record<string, unknown> = {};
    if (sedeIds) {
      filtro.$or = [{ coverage: 'sede', sedeId: { $in: sedeIds.map(oid) } }, { coverage: 'all' }];
    }
    const doc = await this.model
      .findOne(filtro)
      .select('-slips')
      .sort({ period: -1, createdAt: -1 })
      .exec();
    return doc ? resumen(doc) : null;
  }

  async periodoCerradoConEmpleado(periodos: readonly string[], employeeId: string): Promise<string | null> {
    const doc = await this.model
      .findOne({ period: { $in: [...periodos] }, status: 'cerrada', 'slips.employeeId': employeeId })
      .select('period')
      .exec();
    return doc ? doc.period : null;
  }

  async hayCerradaConEmpleados(period: string, employeeIds: readonly string[]): Promise<boolean> {
    const hay = await this.model
      .exists({ period, status: 'cerrada', 'slips.employeeId': { $in: [...employeeIds] } })
      .exec();
    return !!hay;
  }

  async listarDelPeriodoConEmpleados(period: string, employeeIds: readonly string[]): Promise<CorridaResumenData[]> {
    const docs = await this.model
      .find({ period, 'slips.employeeId': { $in: [...employeeIds] } })
      .select('coverage sedeId')
      .exec();
    return docs.map(resumen);
  }

  async listarDelPeriodo(period: string): Promise<CorridaData[]> {
    const docs = await this.model.find({ period }).lean().exec();
    return docs.map((d) => aPlano<CorridaData>(d as unknown as Record<string, unknown>));
  }

  async colillasDeEmpleado(filtro: FiltroColillasDeEmpleado): Promise<ColillasDeEmpleado[]> {
    const docs = await this.model
      .find({
        period: { $in: [...filtro.periodos] },
        status: { $in: [...filtro.estados] },
        'slips.employeeId': filtro.employeeId,
      })
      .select('period slips.employeeId slips.diasTrabajados slips.breakdown')
      .lean()
      .exec();
    return docs.map((d) => ({
      period: d.period,
      slips: (aPlano<{ slips?: ColillaData[] }>(d as unknown as Record<string, unknown>).slips ?? []).filter(
        (s) => s.employeeId === filtro.employeeId,
      ),
    }));
  }

  async crear(nueva: NuevaCorrida): Promise<CorridaData> {
    return plano(await this.model.create(conObjectIds({ ...nueva }, REFS) as never));
  }

  async eliminar(id: string): Promise<void> {
    if (!idValido(id)) return;
    await this.model.deleteOne({ _id: oid(id) }).exec();
  }

  async reemplazarCalculo(
    id: string,
    calculo: { slips: ColillaData[]; totals: TotalesCorrida },
  ): Promise<CorridaData | null> {
    return this.modificar(id, (doc) => {
      doc.slips = conObjectIds(calculo.slips, ['sedeId']) as unknown as PayrollRunDocument['slips'];
      doc.totals = calculo.totals as PayrollRunDocument['totals'];
    });
  }

  fijarPago(id: string, pago: PagoCorrida): Promise<CorridaData | null> {
    return this.modificar(id, (doc) => {
      doc.pago = pago as PayrollRunDocument['pago'];
    });
  }

  cerrar(id: string, cierre: { closedAt: Date; pago?: PagoCorrida }): Promise<CorridaData | null> {
    return this.modificar(id, (doc) => {
      doc.status = 'cerrada';
      doc.closedAt = cierre.closedAt;
      if (cierre.pago) doc.pago = cierre.pago as PayrollRunDocument['pago'];
    });
  }

  reabrir(id: string): Promise<CorridaData | null> {
    return this.modificar(id, (doc) => {
      doc.status = 'borrador';
      doc.closedAt = undefined;
      doc.pago = undefined;
    });
  }

  /** Carga la corrida, aplica el cambio y guarda (con validación). */
  private async modificar(id: string, cambiar: (doc: PayrollRunDocument) => void): Promise<CorridaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    cambiar(doc);
    await doc.save();
    return plano(doc);
  }
}
