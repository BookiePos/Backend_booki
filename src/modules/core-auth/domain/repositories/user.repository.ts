import type {
  NewUser,
  UserPatch,
  UserPublicRecord,
  UserRecord,
} from '../auth-records';

export const USER_REPOSITORY = Symbol('UserRepository');

/** Usuarios de la empresa activa (tenancy: la resuelve la implementación). */
export interface UserRepository {
  findById(id: string): Promise<UserRecord | null>;
  findByEmail(email: string): Promise<UserRecord | null>;
  findByUsername(username: string): Promise<UserRecord | null>;
  /** Todos los usuarios, sin el hash de la contraseña. */
  list(): Promise<UserPublicRecord[]>;
  count(): Promise<number>;
  /** Usuarios con ese rol (activos o no). */
  countByRole(role: string): Promise<number>;
  /** Usuarios ACTIVOS con ese rol (para no quedarse sin Dueño). */
  countActiveByRole(role: string): Promise<number>;
  create(input: NewUser): Promise<UserRecord>;
  /** Escribe solo los campos provistos; `null` si el usuario no existe. */
  update(id: string, patch: UserPatch): Promise<UserRecord | null>;
}
