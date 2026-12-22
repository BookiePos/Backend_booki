import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  basePrueba,
  type BasePrueba,
} from "../../../../shared/db/testing/base-prueba.test";
import { DirectoryPgRepository } from "./directory.pg-repository";

const A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbbbbbb";

describe("DirectoryPgRepository", () => {
  let base: BasePrueba;
  let repo: DirectoryPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new DirectoryPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it("upsertLink crea el vínculo y se busca por email y por username (sin importar mayúsculas)", async () => {
    await repo.upsertLink("Ana@X.com", A, `biz_${A}`, "Ana");
    const porEmail = await repo.findByEmail("ana@x.com");
    expect(porEmail).toMatchObject({
      email: "ana@x.com",
      username: "ana",
      businessId: A,
      dbName: `biz_${A}`,
    });
    expect(porEmail?.id).toMatch(/^[0-9a-f]{24}$/);
    await expect(repo.findByUsername("ANA")).resolves.toMatchObject({
      businessId: A,
    });
    await expect(repo.emailExists("ana@x.com")).resolves.toBe(true);
    await expect(repo.usernameExists("ana")).resolves.toBe(true);
    await expect(repo.emailExists("otro@x.com")).resolves.toBe(false);
    await expect(repo.findByUsername("nadie")).resolves.toBeNull();
  });

  it("upsertLink es idempotente por email y no borra el username si no llega uno", async () => {
    await repo.upsertLink("ana@x.com", A, `biz_${A}`, "ana");
    await repo.upsertLink("ana@x.com", B, `biz_${B}`);
    const e = await repo.findByEmail("ana@x.com");
    expect(e).toMatchObject({
      businessId: B,
      dbName: `biz_${B}`,
      username: "ana",
    });
    expect(
      await base.db.$count(
        (await import("./control.schema")).directorioEmpresas,
      ),
    ).toBe(1);
  });

  it("el username es único en toda la plataforma", async () => {
    await repo.upsertLink("a@x.com", A, `biz_${A}`, "ana");
    await expect(
      repo.upsertLink("b@x.com", B, `biz_${B}`, "ana"),
    ).rejects.toThrow();
  });

  it("unlink solo borra si la empresa coincide", async () => {
    await repo.upsertLink("ana@x.com", A, `biz_${A}`);
    await repo.unlink("ana@x.com", B);
    await expect(repo.emailExists("ana@x.com")).resolves.toBe(true);
    await repo.unlink("ana@x.com", A);
    await expect(repo.emailExists("ana@x.com")).resolves.toBe(false);
  });
});
