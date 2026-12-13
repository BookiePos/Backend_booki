import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  NewUser,
  UserPatch,
  UserPublicRecord,
  UserRecord,
} from '../../domain/auth-records';
import type { UserRepository } from '../../domain/repositories/user.repository';
import { User, UserDocument } from '../schemas/user.schema';

/** Documento de Mongoose → registro plano de dominio. */
export function toUserRecord(doc: UserDocument): UserRecord {
  return {
    id: doc.id,
    email: doc.email,
    username: doc.username,
    passwordHash: doc.passwordHash,
    name: doc.name,
    role: doc.role,
    extraPermissions: doc.extraPermissions,
    sedeIds: doc.sedeIds.map((s) => s.toString()),
    active: doc.active,
    createdAt: (doc as unknown as { createdAt?: Date }).createdAt,
  };
}

/**
 * Usuarios de la empresa activa. `userModel` es el proxy de tenancy: resuelve
 * la base del tenant en cada acceso, así que NADA se consulta en el
 * constructor ni se guarda el modelo real.
 */
@Injectable()
export class UserMongoRepository implements UserRepository {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  async findById(id: string): Promise<UserRecord | null> {
    const doc = await this.userModel.findById(id).exec();
    return doc ? toUserRecord(doc) : null;
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const doc = await this.userModel.findOne({ email }).exec();
    return doc ? toUserRecord(doc) : null;
  }

  async findByUsername(username: string): Promise<UserRecord | null> {
    const doc = await this.userModel.findOne({ username }).exec();
    return doc ? toUserRecord(doc) : null;
  }

  async list(): Promise<UserPublicRecord[]> {
    const docs = await this.userModel.find().select('-passwordHash').exec();
    return docs.map((doc) => {
      const { passwordHash: _omitido, ...publico } = toUserRecord(doc);
      void _omitido;
      return publico;
    });
  }

  count(): Promise<number> {
    return this.userModel.countDocuments().exec();
  }

  countByRole(role: string): Promise<number> {
    return this.userModel.countDocuments({ role }).exec();
  }

  countActiveByRole(role: string): Promise<number> {
    return this.userModel.countDocuments({ role, active: true }).exec();
  }

  async create(input: NewUser): Promise<UserRecord> {
    const doc = await this.userModel.create({
      email: input.email,
      username: input.username,
      passwordHash: input.passwordHash,
      name: input.name,
      role: input.role,
      extraPermissions: input.extraPermissions,
      sedeIds: input.sedeIds.map((id) => new Types.ObjectId(id)),
    });
    return toUserRecord(doc);
  }

  async update(id: string, patch: UserPatch): Promise<UserRecord | null> {
    // Carga + save, como antes: Mongoose escribe solo las rutas modificadas.
    const doc = await this.userModel.findById(id).exec();
    if (!doc) return null;
    if (patch.name !== undefined) doc.name = patch.name;
    if (patch.role !== undefined) doc.role = patch.role;
    if (patch.active !== undefined) doc.active = patch.active;
    if (patch.extraPermissions !== undefined) {
      doc.extraPermissions = patch.extraPermissions;
    }
    if (patch.sedeIds !== undefined) {
      doc.sedeIds = patch.sedeIds.map((sid) => new Types.ObjectId(sid));
    }
    if (patch.passwordHash !== undefined) doc.passwordHash = patch.passwordHash;
    await doc.save();
    return toUserRecord(doc);
  }
}
