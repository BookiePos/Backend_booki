import { Inject, Injectable } from '@nestjs/common';
import type { DirectoryEntry } from '../domain/business';
import {
  DIRECTORY_REPOSITORY,
  type DirectoryRepository,
} from '../domain/repositories/directory.repository';

/**
 * Directorio global email → empresa (base de control). Enruta el login y
 * garantiza unicidad global de correos. Se actualiza cada vez que se crea un
 * usuario en cualquier empresa.
 */
@Injectable()
export class DirectoryService {
  constructor(
    @Inject(DIRECTORY_REPOSITORY)
    private readonly directory: DirectoryRepository,
  ) {}

  /** Empresa a la que pertenece un correo, o null si no está registrado. */
  findByEmail(email: string): Promise<DirectoryEntry | null> {
    return this.directory.findByEmail(email.toLowerCase());
  }

  /** Empresa a la que pertenece un username, o null si no está registrado. */
  findByUsername(username: string): Promise<DirectoryEntry | null> {
    return this.directory.findByUsername(username.toLowerCase());
  }

  /** Quita el vínculo de un alta que no terminó (compensación del registro). */
  async unlink(email: string, businessId: string): Promise<void> {
    await this.directory.unlink(email.toLowerCase(), businessId);
  }

  /** ¿El correo ya está usado por alguna empresa? */
  exists(email: string): Promise<boolean> {
    return this.directory.emailExists(email.toLowerCase());
  }

  /** ¿El username ya está usado por alguna empresa? */
  usernameExists(username: string): Promise<boolean> {
    return this.directory.usernameExists(username.toLowerCase());
  }

  /**
   * Registra (o reafirma) el vínculo email → empresa. Idempotente. Si se pasa
   * `username`, también lo indexa para enrutar el login por username.
   */
  async link(
    email: string,
    businessId: string,
    dbName: string,
    username?: string,
  ): Promise<void> {
    await this.directory.upsertLink(
      email.toLowerCase(),
      businessId,
      dbName,
      username ? username.toLowerCase() : undefined,
    );
  }
}
