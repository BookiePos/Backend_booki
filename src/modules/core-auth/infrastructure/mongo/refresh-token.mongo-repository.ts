import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { RefreshTokenRecord } from '../../domain/auth-records';
import type { RefreshTokenRepository } from '../../domain/repositories/refresh-token.repository';
import {
  RefreshToken,
  RefreshTokenDocument,
} from '../schemas/refresh-token.schema';

/**
 * Refresh tokens de la empresa activa (el modelo es el proxy de tenancy).
 * Conserva la rotación atómica (4.9): `findOneAndUpdate` condicionado a
 * `revoked: false` y sin vencer, de modo que solo UNO de dos refresh
 * simultáneos con el mismo token reclama la fila.
 */
@Injectable()
export class RefreshTokenMongoRepository implements RefreshTokenRepository {
  constructor(
    @InjectModel(RefreshToken.name)
    private readonly refreshModel: Model<RefreshTokenDocument>,
  ) {}

  async create(input: {
    jti: string;
    userId: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.refreshModel.create({
      jti: input.jti,
      userId: new Types.ObjectId(input.userId),
      expiresAt: input.expiresAt,
      revoked: false,
    });
  }

  async claimForRotation(
    jti: string,
    userId: string,
    now: Date,
  ): Promise<boolean> {
    const claimed = await this.refreshModel
      .findOneAndUpdate(
        {
          jti,
          userId: new Types.ObjectId(userId),
          revoked: false,
          expiresAt: { $gt: now },
        },
        { $set: { revoked: true, rotatedAt: now } },
      )
      .exec();
    return claimed != null;
  }

  async findByJti(
    jti: string,
    userId: string,
  ): Promise<RefreshTokenRecord | null> {
    const doc = await this.refreshModel
      .findOne({ jti, userId: new Types.ObjectId(userId) })
      .exec();
    return doc
      ? {
          id: doc.id,
          jti: doc.jti,
          userId: doc.userId.toString(),
          expiresAt: doc.expiresAt,
          revoked: doc.revoked,
          rotatedAt: doc.rotatedAt,
        }
      : null;
  }

  async revokeByJti(jti: string): Promise<void> {
    await this.refreshModel.updateOne({ jti }, { revoked: true }).exec();
  }

  async revokeAllForUser(userId: string, exceptJti?: string): Promise<void> {
    await this.refreshModel
      .updateMany(
        {
          userId: new Types.ObjectId(userId),
          revoked: false,
          ...(exceptJti ? { jti: { $ne: exceptJti } } : {}),
        },
        { $set: { revoked: true } },
      )
      .exec();
  }
}
