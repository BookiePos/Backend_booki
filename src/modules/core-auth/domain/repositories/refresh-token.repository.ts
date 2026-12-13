import type { RefreshTokenRecord } from '../auth-records';

export const REFRESH_TOKEN_REPOSITORY = Symbol('RefreshTokenRepository');

/** Refresh tokens emitidos (para revocarlos y rotarlos). */
export interface RefreshTokenRepository {
  create(input: {
    jti: string;
    userId: string;
    expiresAt: Date;
  }): Promise<void>;
  /**
   * Rotación ATÓMICA: reclama la fila solo si sigue vigente (`revoked: false`
   * y sin vencer) y la marca revocada por rotación. `true` solo para UNA de
   * dos peticiones simultáneas con el mismo token.
   */
  claimForRotation(
    jti: string,
    userId: string,
    now: Date,
  ): Promise<boolean>;
  findByJti(jti: string, userId: string): Promise<RefreshTokenRecord | null>;
  /** Revoca por cierre de sesión (sin `rotatedAt`). */
  revokeByJti(jti: string): Promise<void>;
  /** Revoca todas las sesiones vivas de un usuario, salvo `exceptJti`. */
  revokeAllForUser(userId: string, exceptJti?: string): Promise<void>;
}
