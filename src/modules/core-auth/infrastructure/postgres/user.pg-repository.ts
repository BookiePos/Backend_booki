import { Injectable } from "@nestjs/common";
import { and, asc, count, eq } from "drizzle-orm";
import { nuevoId } from "../../../../shared/db/ids";
import { PostgresService } from "../../../../shared/db/postgres.module";
import { empresaParaConsulta } from "../../../../shared/db/tenancy";
import { filaInsertada } from "../../../control/infrastructure/postgres/filas";
import type {
  NewUser,
  UserPatch,
  UserPublicRecord,
  UserRecord,
} from "../../domain/auth-records";
import type { UserRepository } from "../../domain/repositories/user.repository";
import { users } from "./core-auth.schema";

type Fila = typeof users.$inferSelect;

function toUserRecord(f: Fila): UserRecord {
  return {
    id: f.id,
    email: f.email,
    username: f.username ?? undefined,
    passwordHash: f.passwordHash,
    name: f.name,
    role: f.role,
    extraPermissions: f.extraPermissions,
    sedeIds: f.sedeIds,
    active: f.active,
    createdAt: f.createdAt,
  };
}

// Mongoose guardaba y comparaba email, username y rol en minúsculas y sin espacios.
const norm = (s: string) => s.trim().toLowerCase();

/** Usuarios de la empresa activa (`tenantTx` + filtro `business_id`). */
@Injectable()
export class UserPgRepository implements UserRepository {
  constructor(private readonly pg: PostgresService) {}

  private async uno(
    donde: (b: string) => ReturnType<typeof and>,
  ): Promise<UserRecord | null> {
    const b = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx.select().from(users).where(donde(b)).limit(1),
    );
    return f ? toUserRecord(f) : null;
  }

  findById(id: string): Promise<UserRecord | null> {
    return this.uno((b) => and(eq(users.businessId, b), eq(users.id, id)));
  }

  findByEmail(email: string): Promise<UserRecord | null> {
    return this.uno((b) =>
      and(eq(users.businessId, b), eq(users.email, norm(email))),
    );
  }

  findByUsername(username: string): Promise<UserRecord | null> {
    return this.uno((b) =>
      and(eq(users.businessId, b), eq(users.username, norm(username))),
    );
  }

  async list(): Promise<UserPublicRecord[]> {
    const b = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(users)
        .where(eq(users.businessId, b))
        .orderBy(asc(users.id)),
    );
    return filas.map((f) => {
      const { passwordHash: _omitido, ...publico } = toUserRecord(f);
      void _omitido;
      return publico;
    });
  }

  async count(): Promise<number> {
    const b = empresaParaConsulta();
    const [r] = await this.pg.tenantTx((tx) =>
      tx.select({ n: count() }).from(users).where(eq(users.businessId, b)),
    );
    return r?.n ?? 0;
  }

  async countByRole(role: string): Promise<number> {
    const b = empresaParaConsulta();
    const [r] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: count() })
        .from(users)
        .where(and(eq(users.businessId, b), eq(users.role, norm(role)))),
    );
    return r?.n ?? 0;
  }

  async countActiveByRole(role: string): Promise<number> {
    const b = empresaParaConsulta();
    const [r] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: count() })
        .from(users)
        .where(
          and(
            eq(users.businessId, b),
            eq(users.role, norm(role)),
            eq(users.active, true),
          ),
        ),
    );
    return r?.n ?? 0;
  }

  async create(input: NewUser): Promise<UserRecord> {
    const b = empresaParaConsulta();
    const f = filaInsertada(
      await this.pg.tenantTx((tx) =>
        tx
          .insert(users)
          .values({
            id: nuevoId(),
            businessId: b,
            email: norm(input.email),
            username: input.username ? norm(input.username) : undefined,
            passwordHash: input.passwordHash,
            name: input.name.trim(),
            role: norm(input.role),
            extraPermissions: input.extraPermissions,
            sedeIds: input.sedeIds,
          })
          .returning(),
      ),
    );
    return toUserRecord(f);
  }

  async update(id: string, patch: UserPatch): Promise<UserRecord | null> {
    const set: Partial<typeof users.$inferInsert> = {};
    if (patch.name !== undefined) set.name = patch.name.trim();
    if (patch.role !== undefined) set.role = norm(patch.role);
    if (patch.active !== undefined) set.active = patch.active;
    if (patch.extraPermissions !== undefined)
      set.extraPermissions = patch.extraPermissions;
    if (patch.sedeIds !== undefined) set.sedeIds = patch.sedeIds;
    if (patch.passwordHash !== undefined) set.passwordHash = patch.passwordHash;
    if (Object.keys(set).length === 0) return this.findById(id);
    const b = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .update(users)
        .set(set)
        .where(and(eq(users.businessId, b), eq(users.id, id)))
        .returning(),
    );
    return f ? toUserRecord(f) : null;
  }
}
