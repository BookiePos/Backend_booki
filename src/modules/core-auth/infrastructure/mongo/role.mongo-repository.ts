import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { NewRole, RolePatch, RoleRecord } from '../../domain/auth-records';
import type { RoleRepository } from '../../domain/repositories/role.repository';
import { Role, RoleDocument } from '../schemas/role.schema';

function toRoleRecord(doc: RoleDocument): RoleRecord {
  return {
    id: doc.id,
    key: doc.key,
    name: doc.name,
    description: doc.description,
    permissions: doc.permissions,
    isSystem: doc.isSystem,
    permissionsCustomized: doc.permissionsCustomized ?? false,
  };
}

/** Roles de la empresa activa (el modelo es el proxy de tenancy). */
@Injectable()
export class RoleMongoRepository implements RoleRepository {
  constructor(
    @InjectModel(Role.name) private readonly roleModel: Model<RoleDocument>,
  ) {}

  async listOrdered(): Promise<RoleRecord[]> {
    const docs = await this.roleModel
      .find()
      .sort({ isSystem: -1, name: 1 })
      .exec();
    return docs.map(toRoleRecord);
  }

  async findById(id: string): Promise<RoleRecord | null> {
    const doc = await this.roleModel.findById(id).exec();
    return doc ? toRoleRecord(doc) : null;
  }

  async findByKey(key: string): Promise<RoleRecord | null> {
    const doc = await this.roleModel.findOne({ key }).exec();
    return doc ? toRoleRecord(doc) : null;
  }

  async keyExists(key: string): Promise<boolean> {
    return (await this.roleModel.exists({ key })) != null;
  }

  async create(input: NewRole): Promise<RoleRecord> {
    return toRoleRecord(
      await this.roleModel.create({
        key: input.key,
        name: input.name,
        description: input.description,
        permissions: input.permissions,
        isSystem: input.isSystem,
      }),
    );
  }

  async update(id: string, patch: RolePatch): Promise<RoleRecord | null> {
    // Carga + save, como antes: Mongoose escribe solo las rutas modificadas.
    const doc = await this.roleModel.findById(id).exec();
    if (!doc) return null;
    if (patch.name !== undefined) doc.name = patch.name;
    if (patch.description !== undefined) doc.description = patch.description;
    if (patch.permissions !== undefined) doc.permissions = patch.permissions;
    if (patch.permissionsCustomized !== undefined) {
      doc.permissionsCustomized = patch.permissionsCustomized;
    }
    if (patch.isSystem !== undefined) doc.isSystem = patch.isSystem;
    await doc.save();
    return toRoleRecord(doc);
  }

  async deleteById(id: string): Promise<void> {
    await this.roleModel.deleteOne({ _id: id }).exec();
  }

  async insertSystemRoleIfMissing(input: NewRole): Promise<void> {
    try {
      await this.roleModel
        .updateOne(
          { key: input.key },
          {
            $setOnInsert: {
              name: input.name,
              description: input.description,
              permissions: input.permissions,
              isSystem: true,
            },
          },
          { upsert: true },
        )
        .exec();
    } catch (err) {
      // Dos pedidos a la vez: el segundo choca con la clave única y la fila ya está.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  }

  async upsertSystemRole(input: NewRole): Promise<void> {
    // El filtro va solo por `key` —la clave única— para que el upsert
    // encuentre siempre la fila que existe.
    await this.roleModel
      .updateOne(
        { key: input.key },
        {
          $set: {
            name: input.name,
            description: input.description,
            permissions: input.permissions,
            isSystem: true,
          },
        },
        { upsert: true },
      )
      .exec();
  }
}
