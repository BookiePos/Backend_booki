import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { CuentaContable, CuentaSemilla, NuevaCuentaContable } from '../../domain/asiento';
import type { CuentaContableRepository } from '../../domain/repositories/cuenta-contable.repository';
import { LedgerAccount, LedgerAccountDocument } from '../schemas/ledger-account.schema';

function aCuenta(doc: LedgerAccountDocument): CuentaContable {
  const { _id, ...resto } = doc.toObject() as unknown as Record<string, unknown> & { _id: Types.ObjectId };
  const id = String(_id);
  return { ...resto, id, _id: id } as unknown as CuentaContable;
}

/** Plan de cuentas sobre Mongo (`ledger_accounts`, código único). */
@Injectable()
export class CuentaContableMongoRepository implements CuentaContableRepository {
  constructor(@InjectModel(LedgerAccount.name) private readonly accounts: Model<LedgerAccountDocument>) {}

  /**
   * Upsert por código con `$setOnInsert`: inserta solo lo que falta y nunca
   * pisa una cuenta existente (nombre, tipo ni estado).
   */
  async asegurarPlanBase(plan: readonly CuentaSemilla[]): Promise<void> {
    const codes = plan.map((a) => a.code);
    const found = await this.accounts
      .find({ code: { $in: codes } })
      .select('code')
      .exec();
    const have = new Set(found.map((a) => a.code));
    const missing = plan.filter((a) => !have.has(a.code));
    if (missing.length === 0) return;
    await this.accounts.bulkWrite(
      missing.map((a) => ({
        updateOne: {
          filter: { code: a.code },
          update: {
            $setOnInsert: {
              code: a.code,
              name: a.name,
              type: a.type,
              system: true,
              active: true,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }

  async listar(): Promise<CuentaContable[]> {
    const docs = await this.accounts.find().sort({ code: 1 }).exec();
    return docs.map(aCuenta);
  }

  async buscarPorCodigos(codigos: readonly string[]): Promise<CuentaContable[]> {
    const docs = await this.accounts.find({ code: { $in: [...codigos] } }).exec();
    return docs.map(aCuenta);
  }

  async existe(codigo: string): Promise<boolean> {
    return !!(await this.accounts.exists({ code: codigo }).exec());
  }

  async crear(cuenta: NuevaCuentaContable): Promise<CuentaContable> {
    return aCuenta(await this.accounts.create(cuenta));
  }
}
