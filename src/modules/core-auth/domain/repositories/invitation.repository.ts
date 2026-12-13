import type {
  InvitationListItem,
  InvitationPatch,
  InvitationRecord,
  NewInvitation,
} from '../auth-records';

export const INVITATION_REPOSITORY = Symbol('InvitationRepository');

/** Invitaciones de la empresa activa. */
export interface InvitationRepository {
  create(input: NewInvitation): Promise<InvitationRecord>;
  findById(id: string): Promise<InvitationRecord | null>;
  findByTokenHash(tokenHash: string): Promise<InvitationRecord | null>;
  /** Más recientes primero, con el nombre de quien invitó. */
  listRecent(): Promise<InvitationListItem[]>;
  /** Invitaciones pendientes para un correo. */
  findPendingByEmail(email: string): Promise<InvitationRecord[]>;
  /** Revoca todas las pendientes de un correo (re-invitar). */
  revokePendingByEmail(email: string): Promise<void>;
  /** Escribe solo los campos provistos; `null` si no existe. */
  update(id: string, patch: InvitationPatch): Promise<InvitationRecord | null>;
}
