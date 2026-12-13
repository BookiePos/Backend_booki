import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { dbNameForBusiness } from '../../../../shared/tenancy/tenant-context';
import type {
  BusinessPlanPatch,
  BusinessRecord,
  NewBusiness,
} from '../../domain/business';
import { CONTROL_CONNECTION } from '../../domain/control.constants';
import type { BusinessRepository } from '../../domain/repositories/business.repository';
import { Business, BusinessDocument } from '../schemas/business.schema';

/** Documento de Mongoose → registro plano de dominio. */
export function toBusinessRecord(doc: BusinessDocument): BusinessRecord {
  return {
    id: doc.id,
    name: doc.name,
    nit: doc.nit,
    plan: doc.plan,
    tipoNegocio: doc.tipoNegocio,
    status: doc.status,
    trialEndsAt: doc.trialEndsAt,
    dbName: doc.dbName,
    ownerEmail: doc.ownerEmail,
    addOns: doc.addOns,
    docsThisMonth: doc.docsThisMonth,
    docsPeriod: doc.docsPeriod,
    docCredits: doc.docCredits,
    docCreditPayments: doc.docCreditPayments,
    scansThisMonth: doc.scansThisMonth,
    scansPeriod: doc.scansPeriod,
    createdAt: (doc as unknown as { createdAt?: Date }).createdAt,
  };
}

/**
 * Empresas en la base de control (conexión `control`, no la de ninguna
 * empresa). Conserva tal cual las consultas atómicas del cupo de documentos y
 * de lecturas: son el candado que impide que dos peticiones pasen por el
 * último cupo.
 */
@Injectable()
export class BusinessMongoRepository implements BusinessRepository {
  constructor(
    @InjectModel(Business.name, CONTROL_CONNECTION)
    private readonly businesses: Model<BusinessDocument>,
  ) {}

  async create(input: NewBusiness): Promise<BusinessRecord> {
    const _id = new Types.ObjectId();
    const doc = await this.businesses.create({
      _id,
      name: input.name,
      nit: input.nit,
      plan: input.plan,
      tipoNegocio: input.tipoNegocio,
      status: input.status,
      trialEndsAt: input.trialEndsAt,
      dbName: dbNameForBusiness(_id.toString()),
      ownerEmail: input.ownerEmail,
    });
    return toBusinessRecord(doc);
  }

  async deleteById(id: string): Promise<void> {
    await this.businesses.deleteOne({ _id: id }).exec();
  }

  async findById(id: string): Promise<BusinessRecord | null> {
    const doc = await this.businesses.findById(id).exec();
    return doc ? toBusinessRecord(doc) : null;
  }

  async listActive(): Promise<BusinessRecord[]> {
    const docs = await this.businesses
      .find({ status: { $in: ['trial', 'active'] } })
      .select('_id dbName tipoNegocio status')
      .exec();
    return docs.map(toBusinessRecord);
  }

  async existsByNit(nit: string): Promise<boolean> {
    return (await this.businesses.exists({ nit })) != null;
  }

  async updatePlan(
    id: string,
    patch: BusinessPlanPatch,
  ): Promise<BusinessRecord | null> {
    const set: Record<string, unknown> = {};
    if (patch.plan !== undefined) set.plan = patch.plan;
    if (patch.addOns !== undefined) set.addOns = patch.addOns;
    if (patch.status !== undefined) set.status = patch.status;
    const doc =
      Object.keys(set).length === 0
        ? await this.businesses.findById(id).exec()
        : await this.businesses
            .findByIdAndUpdate(id, { $set: set }, { new: true })
            .exec();
    return doc ? toBusinessRecord(doc) : null;
  }

  async addDocCredits(
    id: string,
    docs: number,
    paymentId: string,
  ): Promise<void> {
    await this.businesses
      .updateOne(
        { _id: id, docCreditPayments: { $ne: paymentId } },
        {
          $inc: { docCredits: docs },
          $addToSet: { docCreditPayments: paymentId },
        },
      )
      .exec();
  }

  async resetDocsPeriodIfChanged(id: string, period: string): Promise<void> {
    await this.businesses
      .updateOne(
        { _id: id, docsPeriod: { $ne: period } },
        { $set: { docsPeriod: period, docsThisMonth: 0 } },
      )
      .exec();
  }

  async takeMonthlyDocument(id: string, base: number): Promise<boolean> {
    const taken = await this.businesses
      .findOneAndUpdate(
        { _id: id, docsThisMonth: { $lt: base } },
        { $inc: { docsThisMonth: 1 } },
      )
      .exec();
    return taken != null;
  }

  async takeDocCredit(id: string): Promise<boolean> {
    const taken = await this.businesses
      .findOneAndUpdate(
        { _id: id, docCredits: { $gt: 0 } },
        { $inc: { docCredits: -1, docsThisMonth: 1 } },
      )
      .exec();
    return taken != null;
  }

  async refundDocCredit(id: string, period: string): Promise<void> {
    await this.businesses
      .updateOne({ _id: id }, [
        {
          $set: {
            docCredits: { $add: ['$docCredits', 1] },
            docsThisMonth: {
              $cond: [
                { $eq: ['$docsPeriod', period] },
                { $max: [0, { $subtract: ['$docsThisMonth', 1] }] },
                '$docsThisMonth',
              ],
            },
          },
        },
      ])
      .exec();
  }

  async refundMonthlyDocument(id: string, period: string): Promise<void> {
    await this.businesses
      .updateOne(
        { _id: id, docsPeriod: period, docsThisMonth: { $gt: 0 } },
        { $inc: { docsThisMonth: -1 } },
      )
      .exec();
  }

  async resetScansPeriodIfChanged(id: string, period: string): Promise<void> {
    await this.businesses
      .updateOne(
        { _id: id, scansPeriod: { $ne: period } },
        { $set: { scansPeriod: period, scansThisMonth: 0 } },
      )
      .exec();
  }

  async takeScan(id: string, base: number): Promise<boolean> {
    const taken = await this.businesses
      .findOneAndUpdate(
        { _id: id, scansThisMonth: { $lt: base } },
        { $inc: { scansThisMonth: 1 } },
      )
      .exec();
    return taken != null;
  }
}
