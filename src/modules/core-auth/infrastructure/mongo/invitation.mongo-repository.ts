import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  InvitationListItem,
  InvitationPatch,
  InvitationRecord,
  NewInvitation,
} from '../../domain/auth-records';
import type { InvitationRepository } from '../../domain/repositories/invitation.repository';
import { Invitation, InvitationDocument } from '../schemas/invitation.schema';
import { User } from '../schemas/user.schema';

function toInvitationRecord(doc: InvitationDocument): InvitationRecord {
  return {
    id: doc.id,
    email: doc.email,
    role: doc.role,
    tokenHash: doc.tokenHash,
    status: doc.status,
    expiresAt: doc.expiresAt,
    invitedBy: doc.invitedBy?.toString(),
    acceptedAt: doc.acceptedAt,
    createdAt: (doc as unknown as { createdAt: Date }).createdAt,
  };
}

/** Invitaciones de la empresa activa (el modelo es el proxy de tenancy). */
@Injectable()
export class InvitationMongoRepository implements InvitationRepository {
  constructor(
    @InjectModel(Invitation.name)
    private readonly invitationModel: Model<InvitationDocument>,
    /**
     * Modelo referenciado por `invitedBy`. Se pasa EXPLÍCITO a `populate` para
     * no depender de que "User" ya esté compilado en la conexión del tenant
     * activo: los modelos se compilan de forma perezosa por empresa, así que
     * quien llegara primero a `GET /invitations` reventaba con
     * MissingSchemaError (500). Mismo arreglo que en `CatalogService`.
     */
    @InjectModel(User.name)
    private readonly userModel: Model<unknown>,
  ) {}

  async create(input: NewInvitation): Promise<InvitationRecord> {
    const doc = await this.invitationModel.create({
      email: input.email,
      role: input.role,
      tokenHash: input.tokenHash,
      status: 'pending',
      expiresAt: input.expiresAt,
      invitedBy: input.invitedBy
        ? new Types.ObjectId(input.invitedBy)
        : undefined,
    });
    return toInvitationRecord(doc);
  }

  async findById(id: string): Promise<InvitationRecord | null> {
    const doc = await this.invitationModel.findById(id).exec();
    return doc ? toInvitationRecord(doc) : null;
  }

  async findByTokenHash(tokenHash: string): Promise<InvitationRecord | null> {
    const doc = await this.invitationModel.findOne({ tokenHash }).exec();
    return doc ? toInvitationRecord(doc) : null;
  }

  async listRecent(): Promise<InvitationListItem[]> {
    const docs = await this.invitationModel
      .find()
      .sort({ createdAt: -1 })
      .populate({ path: 'invitedBy', select: 'name', model: this.userModel })
      .exec();
    return docs.map((doc) => {
      // Tras `populate`, `invitedBy` es el usuario (con su nombre) y no el id.
      const inviter = doc.invitedBy as unknown as
        | { _id?: Types.ObjectId; name?: string }
        | undefined;
      return {
        ...toInvitationRecord(doc),
        invitedBy: inviter?._id?.toString(),
        invitedByName: inviter?.name,
      };
    });
  }

  async findPendingByEmail(email: string): Promise<InvitationRecord[]> {
    const docs = await this.invitationModel
      .find({ email, status: 'pending' })
      .exec();
    return docs.map(toInvitationRecord);
  }

  async revokePendingByEmail(email: string): Promise<void> {
    await this.invitationModel
      .updateMany({ email, status: 'pending' }, { $set: { status: 'revoked' } })
      .exec();
  }

  async update(
    id: string,
    patch: InvitationPatch,
  ): Promise<InvitationRecord | null> {
    // Carga + save, como antes: Mongoose escribe solo las rutas modificadas.
    const doc = await this.invitationModel.findById(id).exec();
    if (!doc) return null;
    if (patch.tokenHash !== undefined) doc.tokenHash = patch.tokenHash;
    if (patch.status !== undefined) doc.status = patch.status;
    if (patch.expiresAt !== undefined) doc.expiresAt = patch.expiresAt;
    if (patch.acceptedAt !== undefined) doc.acceptedAt = patch.acceptedAt;
    await doc.save();
    return toInvitationRecord(doc);
  }
}
