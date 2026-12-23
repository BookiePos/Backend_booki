import { sql } from "drizzle-orm";
import { index, integer, jsonb, text, uniqueIndex } from "drizzle-orm/pg-core";
import {
  app,
  dinero,
  fecha,
  idPk,
  marcasDeTiempo,
  noVacio,
  politicaControl,
  ref,
} from "../../../../shared/db/base";
import type {
  BusinessPlan,
  BusinessStatus,
  BusinessType,
} from "../../domain/control.constants";
import type { BusinessAddOns } from "../../domain/plans";

/**
 * Tablas del plano de control (conexión `control` en Mongo): NO pertenecen a una
 * empresa, así que ninguna lleva `business_id` ni `politicaEmpresa`; llevan
 * `politicaControl` y se consultan con `PostgresService.control(...)`.
 *
 * Ojo con `directorio_empresas` y `password_resets`: guardan a QUÉ empresa
 * apunta cada fila (en Mongo, el campo `businessId`). La columna se llama
 * `empresa_id` —y no `business_id`— porque aquí es un dato de enrutamiento
 * dentro de una tabla de control, no una columna de aislamiento: el verificador
 * de seguridad exige `politicaEmpresa` a toda tabla con `business_id`, y esa
 * política (`business_id = app.current_business_id()`) rompería el login, que
 * consulta sin empresa. La propiedad TS sigue siendo `businessId`.
 */

/** Empresas (tenants). Mongo: `businesses`. Su `id` ES la empresa. */
export const businesses = app
  .table(
    "businesses",
    {
      id: idPk(),
      name: text("name").notNull(),
      nit: text("nit"),
      plan: text("plan").$type<BusinessPlan>().notNull(),
      tipoNegocio: text("tipo_negocio").$type<BusinessType>().notNull(),
      status: text("status").$type<BusinessStatus>().notNull().default("trial"),
      trialEndsAt: fecha("trial_ends_at"),
      dbName: text("db_name").notNull(),
      ownerEmail: text("owner_email").notNull(),
      addOns: jsonb("add_ons").$type<BusinessAddOns>().default({}),
      docsThisMonth: dinero("docs_this_month").default(0),
      docsPeriod: text("docs_period"),
      docCredits: dinero("doc_credits").default(0),
      /** Pagos ya acreditados (idempotencia de `addDocCredits`). */
      docCreditPayments: jsonb("doc_credit_payments")
        .$type<string[]>()
        .default([]),
      scansThisMonth: dinero("scans_this_month").default(0),
      scansPeriod: text("scans_period"),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex("businesses_db_name_uq").on(t.dbName),
      index("businesses_nit_idx").on(t.nit),
      index("businesses_status_idx").on(t.status),
      noVacio("businesses", t.name),
      noVacio("businesses", t.dbName),
      noVacio("businesses", t.ownerEmail),
      politicaControl("businesses"),
    ],
  )
  .enableRLS();

/** Directorio global email/username → empresa. Mongo: `business_directory`. */
export const directorioEmpresas = app
  .table(
    "business_directory",
    {
      id: idPk(),
      email: text("email").notNull(),
      username: text("username"),
      /** Empresa a la que apunta el vínculo (ver nota del archivo sobre `empresa_id`). */
      businessId: ref("empresa_id").notNull(),
      dbName: text("db_name").notNull(),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex("business_directory_email_uq").on(t.email),
      // Postgres trata los NULL como distintos: equivale al índice `sparse` de Mongo.
      uniqueIndex("business_directory_username_uq").on(t.username),
      index("business_directory_empresa_idx").on(t.businessId),
      politicaControl("business_directory"),
    ],
  )
  .enableRLS();

/** Solicitudes de recuperación de contraseña. Mongo: `password_resets`. */
export const passwordResets = app
  .table(
    "password_resets",
    {
      id: idPk(),
      email: text("email").notNull(),
      /** Empresa del usuario (ver nota del archivo sobre `empresa_id`). */
      businessId: ref("empresa_id").notNull(),
      dbName: text("db_name").notNull(),
      userId: ref("user_id").notNull(),
      tokenHash: text("token_hash").notNull(),
      expiresAt: fecha("expires_at").notNull(),
      usedAt: fecha("used_at"),
      ...marcasDeTiempo(),
    },
    (t) => [
      index("password_resets_token_hash_idx").on(t.tokenHash),
      index("password_resets_user_idx").on(t.userId, t.createdAt),
      // Mongo la borraba por TTL (`expiresAt` + 1 día). Postgres no tiene TTL: la
      // limpieza va en `/cron/diario` (borrar `expires_at < now() - interval '1 day'`).
      index("password_resets_expires_idx").on(t.expiresAt),
      noVacio("password_resets", t.email),
      noVacio("password_resets", t.businessId),
      noVacio("password_resets", t.dbName),
      noVacio("password_resets", t.userId),
      noVacio("password_resets", t.tokenHash),
      politicaControl("password_resets"),
    ],
  )
  .enableRLS();

/** Altas que esperan confirmar el correo. Mongo: `registros_pendientes`. */
export const registrosPendientes = app
  .table(
    "registros_pendientes",
    {
      id: idPk(),
      email: text("email").notNull(),
      tipo: text("tipo").$type<"confirmacion" | "aviso">().notNull(),
      tokenHash: text("token_hash"),
      datos: jsonb("datos").$type<Record<string, unknown>>(),
      passwordHash: text("password_hash"),
      expiresAt: fecha("expires_at").notNull(),
      ultimoEnvioAt: fecha("ultimo_envio_at"),
      envios: integer("envios").default(0),
      envioDiaInicio: fecha("envio_dia_inicio"),
      intentosFallidos: integer("intentos_fallidos").default(0),
      consumiendoAt: fecha("consumiendo_at"),
      ...marcasDeTiempo(),
    },
    (t) => [
      // A lo sumo un enlace de confirmación vivo por correo (índice parcial de Mongo).
      uniqueIndex("email_confirmacion_unico")
        .on(t.email)
        .where(sql`${t.tipo} = 'confirmacion'`),
      // Un solo aviso por correo: el upsert de Postgres lo necesita como destino de
      // `on conflict` (en Mongo dos avisos simultáneos podían duplicarse).
      uniqueIndex("email_aviso_unico")
        .on(t.email)
        .where(sql`${t.tipo} = 'aviso'`),
      index("registros_pendientes_token_hash_idx").on(t.tokenHash),
      // TTL de Mongo (`expireAfterSeconds: 0`): limpieza en `/cron/diario`.
      index("registros_pendientes_expires_idx").on(t.expiresAt),
      politicaControl("registros_pendientes"),
    ],
  )
  .enableRLS();

/**
 * Fallos de login por identificador (contador en ventana). Mongo: `login_fallos`
 * en la base de control, con TTL sobre `hasta`. El `id` es la llave ya
 * normalizada (correo o usuario). Limpieza de vencidas en `/cron/diario`
 * (`delete … where hasta < now()`); las vencidas no estorban: la lectura y el
 * `on conflict` ya comparan `hasta` con el reloj.
 */
export const loginFallos = app
  .table(
    "login_fallos",
    {
      id: idPk(),
      hits: integer("hits").notNull().default(0),
      hasta: fecha("hasta").notNull(),
    },
    (t) => [
      index("login_fallos_hasta_idx").on(t.hasta),
      politicaControl("login_fallos"),
    ],
  )
  .enableRLS();
