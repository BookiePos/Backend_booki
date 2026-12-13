/**
 * Tipos planos de dominio de core-auth. Nada de documentos de Mongoose ni
 * ObjectId: los ids viajan como `string`, las fechas como `Date`.
 */

export interface UserRecord {
  id: string;
  email: string;
  /** Nombre de usuario para login (alternativa al email). */
  username?: string;
  passwordHash: string;
  name: string;
  /** Clave del rol (dinámica: la crea el dueño). */
  role: string;
  /** Permisos extra además de los del rol. */
  extraPermissions: string[];
  /** Sedes a las que el usuario tiene acceso. */
  sedeIds: string[];
  active: boolean;
  createdAt?: Date;
}

/** Usuario sin el hash: lo que devuelven los listados. */
export type UserPublicRecord = Omit<UserRecord, 'passwordHash'>;

export interface NewUser {
  email: string;
  username?: string;
  passwordHash: string;
  name: string;
  role: string;
  extraPermissions: string[];
  sedeIds: string[];
}

/** Campos editables de un usuario; solo se escriben los provistos. */
export interface UserPatch {
  name?: string;
  role?: string;
  active?: boolean;
  extraPermissions?: string[];
  sedeIds?: string[];
  passwordHash?: string;
}

export interface RoleRecord {
  id: string;
  key: string;
  name: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
  permissionsCustomized: boolean;
}

export interface NewRole {
  key: string;
  name: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
}

/** Campos editables de un rol; solo se escriben los provistos. */
export interface RolePatch {
  name?: string;
  description?: string;
  permissions?: string[];
  permissionsCustomized?: boolean;
  isSystem?: boolean;
}

export type InvitationStatus = 'pending' | 'accepted' | 'revoked';

export interface InvitationRecord {
  id: string;
  email: string;
  /** Clave del rol que tendrá el usuario al aceptar. */
  role: string;
  /** SHA-256 del token del enlace (el token en claro nunca se guarda). */
  tokenHash: string;
  status: InvitationStatus;
  expiresAt: Date;
  /** Id del usuario que invitó. */
  invitedBy?: string;
  acceptedAt?: Date;
  createdAt: Date;
}

/** Invitación del listado, con el nombre de quien invitó ya resuelto. */
export interface InvitationListItem extends InvitationRecord {
  invitedByName?: string;
}

export interface NewInvitation {
  email: string;
  role: string;
  tokenHash: string;
  expiresAt: Date;
  invitedBy?: string;
}

export interface InvitationPatch {
  tokenHash?: string;
  status?: InvitationStatus;
  expiresAt?: Date;
  acceptedAt?: Date;
}

export interface RefreshTokenRecord {
  id: string;
  jti: string;
  userId: string;
  expiresAt: Date;
  revoked: boolean;
  /** Cuándo se revocó POR ROTACIÓN (distingue robo de cierre de sesión). */
  rotatedAt?: Date;
}

/**
 * ¿Tiene `id` la forma de un identificador de este almacén? (24 hex). Se usa en
 * rutas públicas y claims antes de consultar, para no abrir ni consultar nada
 * con un valor que no puede ser un id.
 */
export function esIdValido(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id);
}
