import type { NewPasswordReset, PasswordResetRecord } from '../business';

export const PASSWORD_RESET_REPOSITORY = Symbol('PasswordResetRepository');

/** Solicitudes de recuperación de contraseña (base de control). */
export interface PasswordResetRepository {
  /** La solicitud sin usar más reciente del usuario, si hay. */
  findLatestUnused(userId: string): Promise<PasswordResetRecord | null>;
  /** Borra las solicitudes sin usar del usuario (un solo enlace vivo). */
  deleteUnused(userId: string): Promise<void>;
  create(input: NewPasswordReset): Promise<PasswordResetRecord>;
  findByTokenHash(tokenHash: string): Promise<PasswordResetRecord | null>;
  markUsed(id: string, usedAt: Date): Promise<void>;
}
