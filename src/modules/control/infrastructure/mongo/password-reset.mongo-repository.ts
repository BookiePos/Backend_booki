import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  NewPasswordReset,
  PasswordResetRecord,
} from '../../domain/business';
import { CONTROL_CONNECTION } from '../../domain/control.constants';
import type { PasswordResetRepository } from '../../domain/repositories/password-reset.repository';
import {
  PasswordReset,
  PasswordResetDocument,
} from '../schemas/password-reset.schema';

function toRecord(doc: PasswordResetDocument): PasswordResetRecord {
  return {
    id: doc.id,
    email: doc.email,
    businessId: doc.businessId,
    dbName: doc.dbName,
    userId: doc.userId,
    tokenHash: doc.tokenHash,
    expiresAt: doc.expiresAt,
    usedAt: doc.usedAt,
    createdAt: (doc as unknown as { createdAt?: Date }).createdAt,
  };
}

/** Solicitudes de recuperación de contraseña (base de control). */
@Injectable()
export class PasswordResetMongoRepository implements PasswordResetRepository {
  constructor(
    @InjectModel(PasswordReset.name, CONTROL_CONNECTION)
    private readonly resets: Model<PasswordResetDocument>,
  ) {}

  async findLatestUnused(userId: string): Promise<PasswordResetRecord | null> {
    const doc = await this.resets
      .findOne({ userId, usedAt: { $exists: false } })
      .sort({ createdAt: -1 })
      .exec();
    return doc ? toRecord(doc) : null;
  }

  async deleteUnused(userId: string): Promise<void> {
    await this.resets
      .deleteMany({ userId, usedAt: { $exists: false } })
      .exec();
  }

  async create(input: NewPasswordReset): Promise<PasswordResetRecord> {
    return toRecord(await this.resets.create(input));
  }

  async findByTokenHash(
    tokenHash: string,
  ): Promise<PasswordResetRecord | null> {
    const doc = await this.resets.findOne({ tokenHash }).exec();
    return doc ? toRecord(doc) : null;
  }

  async markUsed(id: string, usedAt: Date): Promise<void> {
    // Equivale al `reset.usedAt = ...; reset.save()` de antes: toca solo ese campo.
    await this.resets.updateOne({ _id: id }, { $set: { usedAt } }).exec();
  }
}
