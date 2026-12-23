import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  basePrueba,
  type BasePrueba,
} from "../../../../shared/db/testing/base-prueba.test";
import { passwordResets } from "./control.schema";
import { PasswordResetPgRepository } from "./password-reset.pg-repository";

const A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const U1 = "111111111111111111111111";
const U2 = "222222222222222222222222";

describe("PasswordResetPgRepository", () => {
  let base: BasePrueba;
  let repo: PasswordResetPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new PasswordResetPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nuevo = (userId: string, tokenHash: string) =>
    repo.create({
      email: "Ana@X.com",
      businessId: A,
      dbName: `biz_${A}`,
      userId,
      tokenHash,
      expiresAt: new Date("2030-01-01T00:00:00Z"),
    });

  it("create devuelve el registro y se busca por hash del token", async () => {
    const r = await nuevo(U1, "h1");
    expect(r).toMatchObject({
      email: "ana@x.com",
      businessId: A,
      dbName: `biz_${A}`,
      userId: U1,
      tokenHash: "h1",
    });
    expect(r.usedAt).toBeUndefined();
    expect(r.createdAt).toBeInstanceOf(Date);
    await expect(repo.findByTokenHash("h1")).resolves.toMatchObject({
      id: r.id,
    });
    await expect(repo.findByTokenHash("nada")).resolves.toBeNull();
  });

  it("findLatestUnused devuelve la más reciente sin usar; markUsed la saca", async () => {
    const vieja = await nuevo(U1, "h1");
    const nueva = await nuevo(U1, "h2");
    await base.db
      .update(passwordResets)
      .set({ createdAt: new Date("2026-01-01") })
      .where((await import("drizzle-orm")).eq(passwordResets.id, vieja.id));
    expect((await repo.findLatestUnused(U1))?.id).toBe(nueva.id);
    await repo.markUsed(nueva.id, new Date("2026-12-01T10:00:00Z"));
    expect((await repo.findLatestUnused(U1))?.id).toBe(vieja.id);
    expect((await repo.findByTokenHash("h2"))?.usedAt).toEqual(
      new Date("2026-12-01T10:00:00Z"),
    );
    await expect(repo.findLatestUnused(U2)).resolves.toBeNull();
  });

  it("deleteUnused borra solo las sin usar del usuario", async () => {
    const usada = await nuevo(U1, "h1");
    await nuevo(U1, "h2");
    await nuevo(U2, "h3");
    await repo.markUsed(usada.id, new Date());
    await repo.deleteUnused(U1);
    await expect(repo.findByTokenHash("h2")).resolves.toBeNull();
    await expect(repo.findByTokenHash("h1")).resolves.not.toBeNull();
    await expect(repo.findByTokenHash("h3")).resolves.not.toBeNull();
  });

  it("un campo en blanco se rechaza como en Mongoose", async () => {
    const datos = {
      email: "ana@x.com",
      businessId: A,
      dbName: `biz_${A}`,
      userId: U1,
      tokenHash: "h1",
      expiresAt: new Date("2030-01-01T00:00:00Z"),
    };
    for (const campo of ["email", "businessId", "dbName", "userId", "tokenHash"] as const) {
      await expect(repo.create({ ...datos, [campo]: "" })).rejects.toBeInstanceOf(Error);
    }
  });
});
