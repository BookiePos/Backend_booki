import type { NewRole, RolePatch, RoleRecord } from '../auth-records';

export const ROLE_REPOSITORY = Symbol('RoleRepository');

/** Roles de la empresa activa. */
export interface RoleRepository {
  /** Todos, los de sistema primero y luego por nombre. */
  listOrdered(): Promise<RoleRecord[]>;
  findById(id: string): Promise<RoleRecord | null>;
  findByKey(key: string): Promise<RoleRecord | null>;
  keyExists(key: string): Promise<boolean>;
  create(input: NewRole): Promise<RoleRecord>;
  /** Escribe solo los campos provistos; `null` si el rol no existe. */
  update(id: string, patch: RolePatch): Promise<RoleRecord | null>;
  deleteById(id: string): Promise<void>;
  /**
   * Crea el rol de sistema si falta; NUNCA pisa uno existente. Dos pedidos
   * simultáneos no fallan: el que pierde la carrera (clave única) se ignora.
   */
  insertSystemRoleIfMissing(input: NewRole): Promise<void>;
  /** Upsert por clave que refresca nombre, descripción, permisos y `isSystem`. */
  upsertSystemRole(input: NewRole): Promise<void>;
}
