import type { DirectoryEntry } from '../business';

export const DIRECTORY_REPOSITORY = Symbol('DirectoryRepository');

/** Directorio global email/username → empresa. */
export interface DirectoryRepository {
  findByEmail(email: string): Promise<DirectoryEntry | null>;
  findByUsername(username: string): Promise<DirectoryEntry | null>;
  emailExists(email: string): Promise<boolean>;
  usernameExists(username: string): Promise<boolean>;
  /** Registra (o reafirma) el vínculo; idempotente, por email. */
  upsertLink(
    email: string,
    businessId: string,
    dbName: string,
    username?: string,
  ): Promise<void>;
  unlink(email: string, businessId: string): Promise<void>;
}
