import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  basePrueba,
  type BasePrueba,
} from "../../../../shared/db/testing/base-prueba.test";
import {
  dbNameForBusiness,
  TenantContext,
} from "../../../../shared/tenancy/tenant-context";
import { RefreshTokenPgRepository } from "./refresh-token.pg-repository";

const A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const U = "111111111111111111111111";
const V = "222222222222222222222222";
const enA = <T>(fn: () => Promise<T>) =>
  TenantContext.run({ businessId: A, dbName: dbNameForBusiness(A) }, fn);
const enB = <T>(fn: () => Promise<T>) =>
  TenantContext.run({ businessId: B, dbName: dbNameForBusiness(B) }, fn);

/** La rotación atómica (4.9): solo UNO de dos refresh simultáneos reclama la fila. */
describe("RefreshTokenPgRepository", () => {
  let base: BasePrueba;
  let repo: RefreshTokenPgRepository;
  const ahora = new Date("2026-12-13T10:00:00Z");
  const futuro = new Date("2030-01-01T00:00:00Z");

  beforeAll(async () => {
    base = await basePrueba();
    repo = new RefreshTokenPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it("create y findByJti (solo del dueño del token)", async () => {
    await enA(async () => {
      await repo.create({ jti: "j1", userId: U, expiresAt: futuro });
      expect(await repo.findByJti("j1", U)).toMatchObject({
        jti: "j1",
        userId: U,
        expiresAt: futuro,
        revoked: false,
      });
      expect((await repo.findByJti("j1", U))?.rotatedAt).toBeUndefined();
      await expect(repo.findByJti("j1", V)).resolves.toBeNull();
      await expect(repo.findByJti("nada", U)).resolves.toBeNull();
    });
  });

  it("claimForRotation reclama una sola vez, también en paralelo", async () => {
    await enA(async () => {
      await repo.create({ jti: "j1", userId: U, expiresAt: futuro });
      const r = await Promise.all([
        repo.claimForRotation("j1", U, ahora),
        repo.claimForRotation("j1", U, ahora),
        repo.claimForRotation("j1", U, ahora),
      ]);
      expect(r.filter(Boolean)).toHaveLength(1);
      expect(await repo.findByJti("j1", U)).toMatchObject({
        revoked: true,
        rotatedAt: ahora,
      });
    });
  });

  it("no reclama uno vencido, revocado o de otro usuario", async () => {
    await enA(async () => {
      await repo.create({
        jti: "vencido",
        userId: U,
        expiresAt: new Date("2026-01-01"),
      });
      await repo.create({ jti: "ajeno", userId: V, expiresAt: futuro });
      await repo.create({ jti: "revocado", userId: U, expiresAt: futuro });
      await repo.revokeByJti("revocado");
      await expect(repo.claimForRotation("vencido", U, ahora)).resolves.toBe(
        false,
      );
      await expect(repo.claimForRotation("ajeno", U, ahora)).resolves.toBe(
        false,
      );
      await expect(repo.claimForRotation("revocado", U, ahora)).resolves.toBe(
        false,
      );
      // revocar por cierre de sesión no marca rotatedAt
      expect((await repo.findByJti("revocado", U))?.rotatedAt).toBeUndefined();
    });
  });

  it("revokeAllForUser revoca las vivas del usuario salvo exceptJti", async () => {
    await enA(async () => {
      await repo.create({ jti: "a", userId: U, expiresAt: futuro });
      await repo.create({ jti: "b", userId: U, expiresAt: futuro });
      await repo.create({ jti: "c", userId: V, expiresAt: futuro });
      await repo.revokeAllForUser(U, "a");
      expect((await repo.findByJti("a", U))?.revoked).toBe(false);
      expect((await repo.findByJti("b", U))?.revoked).toBe(true);
      expect((await repo.findByJti("c", V))?.revoked).toBe(false);
      await repo.revokeAllForUser(U);
      expect((await repo.findByJti("a", U))?.revoked).toBe(true);
    });
  });

  it("el jti es único por empresa", async () => {
    await enA(() => repo.create({ jti: "j1", userId: U, expiresAt: futuro }));
    await expect(
      enA(() => repo.create({ jti: "j1", userId: U, expiresAt: futuro })),
    ).rejects.toThrow();
    await expect(
      enB(() => repo.create({ jti: "j1", userId: U, expiresAt: futuro })),
    ).resolves.toBeUndefined();
  });

  it("aislamiento: la empresa B no ve, reclama ni revoca los tokens de A", async () => {
    await enA(() => repo.create({ jti: "j1", userId: U, expiresAt: futuro }));
    await enB(async () => {
      await expect(repo.findByJti("j1", U)).resolves.toBeNull();
      await expect(repo.claimForRotation("j1", U, ahora)).resolves.toBe(false);
      await repo.revokeByJti("j1");
      await repo.revokeAllForUser(U);
    });
    await enA(async () =>
      expect((await repo.findByJti("j1", U))?.revoked).toBe(false),
    );
  });

  it("un jti en blanco se rechaza como en Mongoose", async () => {
    await enA(async () => {
      await expect(
        repo.create({ jti: "", userId: U, expiresAt: futuro }),
      ).rejects.toBeInstanceOf(Error);
    });
  });
});
