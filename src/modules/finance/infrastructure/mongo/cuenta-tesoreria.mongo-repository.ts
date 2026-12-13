import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  CambiosCuentaTesoreria,
  CuentaTesoreriaData,
  NuevaCuentaTesoreria,
} from '../../domain/finanzas';
import type { AccountAutoKey } from '../../domain/finance.constants';
import type { CuentaTesoreriaRepository } from '../../domain/repositories/cuenta-tesoreria.repository';
import { FinanceAccount, FinanceAccountDocument } from '../schemas/finance-account.schema';
import { aPlano, aplicar, oid, oids } from './plano';

const plano = (doc: FinanceAccountDocument): CuentaTesoreriaData => aPlano<CuentaTesoreriaData>(doc, ['sedeId']);

/** Cuentas de tesorería sobre Mongo (`finance_accounts`). */
@Injectable()
export class CuentaTesoreriaMongoRepository implements CuentaTesoreriaRepository {
  constructor(@InjectModel(FinanceAccount.name) private readonly cuentas: Model<FinanceAccountDocument>) {}

  async listar(sedeIds: readonly string[] | null): Promise<CuentaTesoreriaData[]> {
    // Las de sus sedes + las consolidadas (sin sede).
    const filtro = sedeIds ? { $or: [{ sedeId: { $in: oids(sedeIds) } }, { sedeId: null }] } : {};
    const docs = await this.cuentas.find(filtro).sort({ name: 1 }).exec();
    return docs.map(plano);
  }

  async listarActivasPorLlave(llave: AccountAutoKey): Promise<CuentaTesoreriaData[]> {
    const docs = await this.cuentas.find({ active: true, autoMethods: llave }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<CuentaTesoreriaData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.cuentas.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nueva: NuevaCuentaTesoreria): Promise<CuentaTesoreriaData> {
    const doc = await this.cuentas.create({
      ...nueva,
      sedeId: nueva.sedeId ? oid(nueva.sedeId) : null,
    });
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosCuentaTesoreria): Promise<CuentaTesoreriaData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.cuentas.findById(id).exec();
    if (!doc) return null;
    aplicar(doc as unknown as Record<string, unknown>, cambios);
    await doc.save();
    return plano(doc);
  }
}
