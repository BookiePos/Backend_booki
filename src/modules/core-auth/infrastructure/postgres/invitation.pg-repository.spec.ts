import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  basePrueba,
  type BasePrueba,
} from "../../../../shared/db/testing/base-prueba.test";
import {
  dbNameForBusiness,
  TenantContext,
} from "../../../../shared/tenancy/tenant-context";
import { InvitationPgRepository } from "./invitation.pg-repository";
import { UserPgRepository } from "./user.pg-repository";

const A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const enA = <T>(fn: () => Promise<T>) =>
  TenantContext.run({ businessId: A, dbName: dbNameForBusiness(A) }, fn);
const enB = <T>(fn: () => Promise<T>) =>
  TenantContext.run({ businessId: B, dbName: dbNameForBusiness(B) }, fn);

describe("InvitationPgRepository", () => {
  let base: BasePrueba;
  let repo: InvitationPgRepository;
  let usuarios: UserPgRepository;
  const futuro = new Date("2030-01-01T00:00:00Z");

  beforeAll(async () => {
    base = await basePrueba();
    repo = new InvitationPgRepository(base.servicio);
    usuarios = new UserPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nueva = (
    email = "Nuevo@X.com",
    extra: { invitedBy?: string; tokenHash?: string } = {},
  ) =>
    repo.create({
      email,
      role: "cashier",
      tokenHash: extra.tokenHash ?? "h1",
      expiresAt: futuro,
      invitedBy: extra.invitedBy,
    });

  it("create deja la invitación pendiente y se busca por id y por hash", async () => {
    const i = await enA(() => nueva());
    expect(i).toMatchObject({
      email: "nuevo@x.com",
      role: "cashier",
      status: "pending",
      tokenHash: "h1",
      expiresAt: futuro,
    });
    expect(i.invitedBy).toBeUndefined();
    expect(i.createdAt).toBeInstanceOf(Date);
    await enA(async () => {
      await expect(repo.findById(i.id)).resolves.toMatchObject({ id: i.id });
      await expect(repo.findByTokenHash("h1")).resolves.toMatchObject({
        id: i.id,
      });
      await expect(repo.findByTokenHash("x")).resolves.toBeNull();
    });
  });

  it("listRecent: más recientes primero, con el nombre de quien invitó", async () => {
    await enA(async () => {
      const dueno = await usuarios.create({
        email: "d@x.com",
        passwordHash: "p",
        name: "Dueña",
        role: "owner",
        extraPermissions: [],
        sedeIds: [],
      });
      const vieja = await nueva("a@x.com", {
        invitedBy: dueno.id,
        tokenHash: "h1",
      });
      await nueva("b@x.com", { tokenHash: "h2" });
      await base.db.execute(
        (await import("drizzle-orm"))
          .sql`update app.invitations set created_at = '2026-01-01' where id = ${vieja.id}`,
      );
      const lista = await repo.listRecent();
      expect(lista.map((i) => i.email)).toEqual(["b@x.com", "a@x.com"]);
      expect(lista[1]).toMatchObject({
        invitedBy: dueno.id,
        invitedByName: "Dueña",
      });
      expect(lista[0]!.invitedByName).toBeUndefined();
    });
  });

  it("findPendingByEmail y revokePendingByEmail solo tocan las pendientes de ese correo", async () => {
    await enA(async () => {
      const a = await nueva("a@x.com", { tokenHash: "h1" });
      await nueva("a@x.com", { tokenHash: "h2" });
      await nueva("b@x.com", { tokenHash: "h3" });
      await repo.update(a.id, { status: "accepted" });
      expect(await repo.findPendingByEmail("A@x.com")).toHaveLength(1);
      await repo.revokePendingByEmail("a@x.com");
      expect(await repo.findPendingByEmail("a@x.com")).toHaveLength(0);
      expect((await repo.findById(a.id))?.status).toBe("accepted");
      expect(await repo.findPendingByEmail("b@x.com")).toHaveLength(1);
    });
  });

  it("update escribe solo lo provisto; null si no existe", async () => {
    const i = await enA(() => nueva());
    const acepto = new Date("2026-12-01T00:00:00Z");
    await enA(async () => {
      const u = await repo.update(i.id, {
        status: "accepted",
        acceptedAt: acepto,
      });
      expect(u).toMatchObject({
        status: "accepted",
        acceptedAt: acepto,
        tokenHash: "h1",
        email: "nuevo@x.com",
      });
      const r = await repo.update(i.id, {
        tokenHash: "h9",
        expiresAt: new Date("2031-01-01T00:00:00Z"),
      });
      expect(r).toMatchObject({ tokenHash: "h9", status: "accepted" });
      await expect(
        repo.update("0".repeat(24), { status: "revoked" }),
      ).resolves.toBeNull();
    });
  });

  it("aislamiento: la empresa B no ve ni modifica las invitaciones de A", async () => {
    const i = await enA(() => nueva());
    await enB(async () => {
      await expect(repo.findById(i.id)).resolves.toBeNull();
      await expect(repo.findByTokenHash("h1")).resolves.toBeNull();
      expect(await repo.listRecent()).toEqual([]);
      expect(await repo.findPendingByEmail("nuevo@x.com")).toEqual([]);
      await repo.revokePendingByEmail("nuevo@x.com");
      await expect(
        repo.update(i.id, { status: "revoked" }),
      ).resolves.toBeNull();
    });
    await enA(async () =>
      expect((await repo.findById(i.id))?.status).toBe("pending"),
    );
  });

  it("un correo, un rol o un hash en blanco se rechaza como en Mongoose", async () => {
    await enA(async () => {
      await expect(nueva("")).rejects.toBeInstanceOf(Error);
      await expect(
        repo.create({ email: "a@x.com", role: "", tokenHash: "h9", expiresAt: futuro }),
      ).rejects.toBeInstanceOf(Error);
      await expect(nueva("a@x.com", { tokenHash: "" })).rejects.toBeInstanceOf(Error);
    });
  });
});
