import { Injectable } from "@nestjs/common";
import { and, desc, eq, isNull } from "drizzle-orm";
import { nuevoId } from "../../../../shared/db/ids";
import { PostgresService } from "../../../../shared/db/postgres.module";
import { filaInsertada } from "./filas";
import type {
  NewPasswordReset,
  PasswordResetRecord,
} from "../../domain/business";
import type { PasswordResetRepository } from "../../domain/repositories/password-reset.repository";
import { passwordResets } from "./control.schema";

type Fila = typeof passwordResets.$inferSelect;

function toRecord(f: Fila): PasswordResetRecord {
  return {
    id: f.id,
    email: f.email,
    businessId: f.businessId,
    dbName: f.dbName,
    userId: f.userId,
    tokenHash: f.tokenHash,
    expiresAt: f.expiresAt,
    usedAt: f.usedAt ?? undefined,
    createdAt: f.createdAt,
  };
}

/** Solicitudes de recuperación de contraseña (plano de control). */
@Injectable()
export class PasswordResetPgRepository implements PasswordResetRepository {
  constructor(private readonly pg: PostgresService) {}

  async findLatestUnused(userId: string): Promise<PasswordResetRecord | null> {
    const [f] = await this.pg.control((tx) =>
      tx
        .select()
        .from(passwordResets)
        .where(
          and(eq(passwordResets.userId, userId), isNull(passwordResets.usedAt)),
        )
        // `id` desempata solicitudes del mismo instante (los ids nuevos ordenan por fecha).
        .orderBy(desc(passwordResets.createdAt), desc(passwordResets.id))
        .limit(1),
    );
    return f ? toRecord(f) : null;
  }

  async deleteUnused(userId: string): Promise<void> {
    await this.pg.control((tx) =>
      tx
        .delete(passwordResets)
        .where(
          and(eq(passwordResets.userId, userId), isNull(passwordResets.usedAt)),
        ),
    );
  }

  async create(input: NewPasswordReset): Promise<PasswordResetRecord> {
    const f = filaInsertada(
      await this.pg.control((tx) =>
        tx
          .insert(passwordResets)
          .values({
            id: nuevoId(),
            email: input.email.trim().toLowerCase(),
            businessId: input.businessId,
            dbName: input.dbName,
            userId: input.userId,
            tokenHash: input.tokenHash,
            expiresAt: input.expiresAt,
          })
          .returning(),
      ),
    );
    return toRecord(f);
  }

  async findByTokenHash(
    tokenHash: string,
  ): Promise<PasswordResetRecord | null> {
    const [f] = await this.pg.control((tx) =>
      tx
        .select()
        .from(passwordResets)
        .where(eq(passwordResets.tokenHash, tokenHash))
        .limit(1),
    );
    return f ? toRecord(f) : null;
  }

  async markUsed(id: string, usedAt: Date): Promise<void> {
    await this.pg.control((tx) =>
      tx
        .update(passwordResets)
        .set({ usedAt })
        .where(eq(passwordResets.id, id)),
    );
  }
}
