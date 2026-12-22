import { Injectable } from "@nestjs/common";
import { and, eq, gt, ne } from "drizzle-orm";
import { nuevoId } from "../../../../shared/db/ids";
import { PostgresService } from "../../../../shared/db/postgres.module";
import { empresaParaConsulta } from "../../../../shared/db/tenancy";
import type { RefreshTokenRecord } from "../../domain/auth-records";
import type { RefreshTokenRepository } from "../../domain/repositories/refresh-token.repository";
import { refreshTokens as t } from "./core-auth.schema";

/**
 * Refresh tokens de la empresa activa. Conserva la rotación atómica (4.9): un
 * `update … where revoked = false and expires_at > now returning`, de modo que
 * solo UNO de dos refresh simultáneos con el mismo token reclama la fila.
 * Funciona en los flujos pre-auth (login/refresh), que abren `TenantContext.run`.
 */
@Injectable()
export class RefreshTokenPgRepository implements RefreshTokenRepository {
  constructor(private readonly pg: PostgresService) {}

  async create(input: {
    jti: string;
    userId: string;
    expiresAt: Date;
  }): Promise<void> {
    const b = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx.insert(t).values({
        id: nuevoId(),
        businessId: b,
        jti: input.jti,
        userId: input.userId,
        expiresAt: input.expiresAt,
        revoked: false,
      }),
    );
  }

  async claimForRotation(
    jti: string,
    userId: string,
    now: Date,
  ): Promise<boolean> {
    const b = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .update(t)
        .set({ revoked: true, rotatedAt: now })
        .where(
          and(
            eq(t.businessId, b),
            eq(t.jti, jti),
            eq(t.userId, userId),
            eq(t.revoked, false),
            gt(t.expiresAt, now),
          ),
        )
        .returning({ id: t.id }),
    );
    return filas.length > 0;
  }

  async findByJti(
    jti: string,
    userId: string,
  ): Promise<RefreshTokenRecord | null> {
    const b = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(t)
        .where(and(eq(t.businessId, b), eq(t.jti, jti), eq(t.userId, userId)))
        .limit(1),
    );
    return f
      ? {
          id: f.id,
          jti: f.jti,
          userId: f.userId,
          expiresAt: f.expiresAt,
          revoked: f.revoked,
          rotatedAt: f.rotatedAt ?? undefined,
        }
      : null;
  }

  async revokeByJti(jti: string): Promise<void> {
    const b = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(t)
        .set({ revoked: true })
        .where(and(eq(t.businessId, b), eq(t.jti, jti))),
    );
  }

  async revokeAllForUser(userId: string, exceptJti?: string): Promise<void> {
    const b = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(t)
        .set({ revoked: true })
        .where(
          and(
            eq(t.businessId, b),
            eq(t.userId, userId),
            eq(t.revoked, false),
            exceptJti ? ne(t.jti, exceptJti) : undefined,
          ),
        ),
    );
  }
}
