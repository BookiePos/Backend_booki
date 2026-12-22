import { Injectable } from "@nestjs/common";
import { and, desc, eq } from "drizzle-orm";
import { nuevoId } from "../../../../shared/db/ids";
import { PostgresService } from "../../../../shared/db/postgres.module";
import { empresaParaConsulta } from "../../../../shared/db/tenancy";
import { filaInsertada } from "../../../control/infrastructure/postgres/filas";
import type {
  InvitationListItem,
  InvitationPatch,
  InvitationRecord,
  NewInvitation,
} from "../../domain/auth-records";
import type { InvitationRepository } from "../../domain/repositories/invitation.repository";
import { invitations, users } from "./core-auth.schema";

type Fila = typeof invitations.$inferSelect;

function toInvitationRecord(f: Fila): InvitationRecord {
  return {
    id: f.id,
    email: f.email,
    role: f.role,
    tokenHash: f.tokenHash,
    status: f.status,
    expiresAt: f.expiresAt,
    invitedBy: f.invitedBy ?? undefined,
    acceptedAt: f.acceptedAt ?? undefined,
    createdAt: f.createdAt,
  };
}

const norm = (s: string) => s.trim().toLowerCase();

/** Invitaciones de la empresa activa (`tenantTx` + filtro `business_id`). */
@Injectable()
export class InvitationPgRepository implements InvitationRepository {
  constructor(private readonly pg: PostgresService) {}

  async create(input: NewInvitation): Promise<InvitationRecord> {
    const b = empresaParaConsulta();
    const f = filaInsertada(
      await this.pg.tenantTx((tx) =>
        tx
          .insert(invitations)
          .values({
            id: nuevoId(),
            businessId: b,
            email: norm(input.email),
            role: input.role.trim(),
            tokenHash: input.tokenHash,
            status: "pending",
            expiresAt: input.expiresAt,
            invitedBy: input.invitedBy,
          })
          .returning(),
      ),
    );
    return toInvitationRecord(f);
  }

  async findById(id: string): Promise<InvitationRecord | null> {
    const b = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(invitations)
        .where(and(eq(invitations.businessId, b), eq(invitations.id, id)))
        .limit(1),
    );
    return f ? toInvitationRecord(f) : null;
  }

  async findByTokenHash(tokenHash: string): Promise<InvitationRecord | null> {
    const b = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(invitations)
        .where(
          and(
            eq(invitations.businessId, b),
            eq(invitations.tokenHash, tokenHash),
          ),
        )
        .limit(1),
    );
    return f ? toInvitationRecord(f) : null;
  }

  async listRecent(): Promise<InvitationListItem[]> {
    const b = empresaParaConsulta();
    // `populate({ path: 'invitedBy', select: 'name' })` → left join a usuarios (misma empresa).
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({
          inv: invitations,
          inviterId: users.id,
          invitedByName: users.name,
        })
        .from(invitations)
        .leftJoin(
          users,
          and(eq(users.id, invitations.invitedBy), eq(users.businessId, b)),
        )
        .where(eq(invitations.businessId, b))
        .orderBy(desc(invitations.createdAt), desc(invitations.id)),
    );
    return filas.map((r) => ({
      ...toInvitationRecord(r.inv),
      // Como el `populate`: si el usuario que invitó ya no existe, no hay id ni nombre.
      invitedBy: r.inviterId ?? undefined,
      invitedByName: r.invitedByName ?? undefined,
    }));
  }

  async findPendingByEmail(email: string): Promise<InvitationRecord[]> {
    const b = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(invitations)
        .where(
          and(
            eq(invitations.businessId, b),
            eq(invitations.email, norm(email)),
            eq(invitations.status, "pending"),
          ),
        ),
    );
    return filas.map(toInvitationRecord);
  }

  async revokePendingByEmail(email: string): Promise<void> {
    const b = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(invitations)
        .set({ status: "revoked" })
        .where(
          and(
            eq(invitations.businessId, b),
            eq(invitations.email, norm(email)),
            eq(invitations.status, "pending"),
          ),
        ),
    );
  }

  async update(
    id: string,
    patch: InvitationPatch,
  ): Promise<InvitationRecord | null> {
    const set: Partial<typeof invitations.$inferInsert> = {};
    if (patch.tokenHash !== undefined) set.tokenHash = patch.tokenHash;
    if (patch.status !== undefined) set.status = patch.status;
    if (patch.expiresAt !== undefined) set.expiresAt = patch.expiresAt;
    if (patch.acceptedAt !== undefined) set.acceptedAt = patch.acceptedAt;
    if (Object.keys(set).length === 0) return this.findById(id);
    const b = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .update(invitations)
        .set(set)
        .where(and(eq(invitations.businessId, b), eq(invitations.id, id)))
        .returning(),
    );
    return f ? toInvitationRecord(f) : null;
  }
}
