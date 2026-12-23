import { boolean, index, jsonb, text, uniqueIndex } from "drizzle-orm/pg-core";
import {
  app,
  businessId,
  fecha,
  idPk,
  marcasDeTiempo,
  noVacio,
  politicaEmpresa,
  ref,
} from "../../../../shared/db/base";
import type { InvitationStatus } from "../../domain/auth-records";

/**
 * Tablas de core-auth. Todas viven en la base de CADA empresa (`biz_<id>` en
 * Mongo), así que llevan `business_id` + `politicaEmpresa`. La tabla de fallos
 * de login (`login_fallos`) es de control y está en el esquema de `control`.
 */

/** Usuarios de la empresa. Mongo: `users`. */
export const users = app
  .table(
    "users",
    {
      id: idPk(),
      businessId: businessId(),
      email: text("email").notNull(),
      username: text("username"),
      passwordHash: text("password_hash").notNull(),
      name: text("name").notNull(),
      role: text("role").notNull().default("cashier"),
      extraPermissions: jsonb("extra_permissions")
        .$type<string[]>()
        .notNull()
        .default([]),
      sedeIds: jsonb("sede_ids").$type<string[]>().notNull().default([]),
      active: boolean("active").notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      index("users_business_id_idx").on(t.businessId),
      uniqueIndex("users_business_email_uq").on(t.businessId, t.email),
      // Único por empresa; los NULL no chocan (equivale al `sparse` de Mongo).
      uniqueIndex("users_business_username_uq").on(t.businessId, t.username),
      noVacio("users", t.email),
      noVacio("users", t.passwordHash),
      noVacio("users", t.name),
      noVacio("users", t.role),
      politicaEmpresa("users"),
    ],
  )
  .enableRLS();

/** Roles de la empresa. Mongo: `roles`. */
export const roles = app
  .table(
    "roles",
    {
      id: idPk(),
      businessId: businessId(),
      key: text("key").notNull(),
      name: text("name").notNull(),
      description: text("description").notNull().default(""),
      permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
      isSystem: boolean("is_system").notNull().default(false),
      permissionsCustomized: boolean("permissions_customized")
        .notNull()
        .default(false),
      ...marcasDeTiempo(),
    },
    (t) => [
      index("roles_business_id_idx").on(t.businessId),
      uniqueIndex("roles_business_key_uq").on(t.businessId, t.key),
      politicaEmpresa("roles"),
    ],
  )
  .enableRLS();

/** Invitaciones a unirse a la empresa. Mongo: `invitations`. */
export const invitations = app
  .table(
    "invitations",
    {
      id: idPk(),
      businessId: businessId(),
      email: text("email").notNull(),
      role: text("role").notNull(),
      tokenHash: text("token_hash").notNull(),
      status: text("status")
        .$type<InvitationStatus>()
        .notNull()
        .default("pending"),
      expiresAt: fecha("expires_at").notNull(),
      invitedBy: ref("invited_by"),
      acceptedAt: fecha("accepted_at"),
      ...marcasDeTiempo(),
    },
    (t) => [
      index("invitations_business_id_idx").on(t.businessId),
      index("invitations_business_token_idx").on(t.businessId, t.tokenHash),
      index("invitations_business_email_idx").on(t.businessId, t.email),
      noVacio("invitations", t.email),
      noVacio("invitations", t.role),
      noVacio("invitations", t.tokenHash),
      politicaEmpresa("invitations"),
    ],
  )
  .enableRLS();

/**
 * Refresh tokens emitidos. Mongo: `refresh_tokens`, con TTL sobre `expiresAt`:
 * aquí la limpieza (`delete … where expires_at < now()`) va en `/cron/diario`.
 * Un token vencido ya se rechaza porque `claimForRotation` compara `expires_at`.
 */
export const refreshTokens = app
  .table(
    "refresh_tokens",
    {
      id: idPk(),
      businessId: businessId(),
      jti: text("jti").notNull(),
      userId: ref("user_id").notNull(),
      expiresAt: fecha("expires_at").notNull(),
      revoked: boolean("revoked").notNull().default(false),
      rotatedAt: fecha("rotated_at"),
      ...marcasDeTiempo(),
    },
    (t) => [
      index("refresh_tokens_business_id_idx").on(t.businessId),
      uniqueIndex("refresh_tokens_business_jti_uq").on(t.businessId, t.jti),
      index("refresh_tokens_business_user_idx").on(t.businessId, t.userId),
      index("refresh_tokens_expires_idx").on(t.expiresAt),
      noVacio("refresh_tokens", t.jti),
      politicaEmpresa("refresh_tokens"),
    ],
  )
  .enableRLS();
