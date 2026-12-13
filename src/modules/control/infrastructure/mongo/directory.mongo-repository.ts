import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { DirectoryEntry } from '../../domain/business';
import { CONTROL_CONNECTION } from '../../domain/control.constants';
import type { DirectoryRepository } from '../../domain/repositories/directory.repository';
import {
  BusinessDirectory,
  BusinessDirectoryDocument,
} from '../schemas/business-directory.schema';

function toEntry(doc: BusinessDirectoryDocument): DirectoryEntry {
  return {
    id: doc.id,
    email: doc.email,
    username: doc.username,
    businessId: doc.businessId,
    dbName: doc.dbName,
  };
}

/** Directorio global email/username → empresa (base de control). */
@Injectable()
export class DirectoryMongoRepository implements DirectoryRepository {
  constructor(
    @InjectModel(BusinessDirectory.name, CONTROL_CONNECTION)
    private readonly directory: Model<BusinessDirectoryDocument>,
  ) {}

  async findByEmail(email: string): Promise<DirectoryEntry | null> {
    const doc = await this.directory.findOne({ email }).exec();
    return doc ? toEntry(doc) : null;
  }

  async findByUsername(username: string): Promise<DirectoryEntry | null> {
    const doc = await this.directory.findOne({ username }).exec();
    return doc ? toEntry(doc) : null;
  }

  async emailExists(email: string): Promise<boolean> {
    return (await this.directory.exists({ email })) != null;
  }

  async usernameExists(username: string): Promise<boolean> {
    return (await this.directory.exists({ username })) != null;
  }

  async upsertLink(
    email: string,
    businessId: string,
    dbName: string,
    username?: string,
  ): Promise<void> {
    const set: Record<string, string> = { businessId, dbName };
    if (username) set.username = username;
    await this.directory
      .updateOne({ email }, { $set: set }, { upsert: true })
      .exec();
  }

  async unlink(email: string, businessId: string): Promise<void> {
    await this.directory.deleteOne({ email, businessId }).exec();
  }
}
