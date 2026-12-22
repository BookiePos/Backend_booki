import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  basePrueba,
  type BasePrueba,
} from "../../../../shared/db/testing/base-prueba.test";
import {
  dbNameForBusiness,
  TenantContext,
} from "../../../../shared/tenancy/tenant-context";
import type { NewRole } from "../../domain/auth-records";
import { RolePgRepository } from "./role.pg-repository";

const A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const enA = <T>(fn: () => Promise<T>) =>
  TenantContext.run({ businessId: A, dbName: dbNameForBusiness(A) }, fn);
const enB = <T>(fn: () => Promise<T>) =>
  TenantContext.run({ businessId: B, dbName: dbNameForBusiness(B) }, fn);

describe("RolePgRepository", () => {
  let base: BasePrueba;
  let repo: RolePgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new RolePgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const rol = (key: string, extra: Partial<NewRole> = {}): NewRole => ({
    key,
    name: key.toUpperCase(),
    description: "",
    permissions: ["a.b"],
    isSystem: false,
    ...extra,
  });

  it("create normaliza la clave y se busca por id y por clave", async () => {
    const r = await enA(() => repo.create(rol(" Cajero-Tarde ")));
    expect(r).toMatchObject({
      key: "cajero-tarde",
      permissions: ["a.b"],
      isSystem: false,
      permissionsCustomized: false,
    });
    await enA(async () => {
      await expect(repo.findById(r.id)).resolves.toMatchObject({
        key: "cajero-tarde",
      });
      await expect(repo.findByKey("CAJERO-TARDE")).resolves.toMatchObject({
        id: r.id,
      });
      await expect(repo.keyExists("cajero-tarde")).resolves.toBe(true);
      await expect(repo.keyExists("nada")).resolves.toBe(false);
    });
  });

  it("la clave es única por empresa", async () => {
    await enA(() => repo.create(rol("x")));
    await expect(enA(() => repo.create(rol("x")))).rejects.toThrow();
    await expect(enB(() => repo.create(rol("x")))).resolves.toBeDefined();
  });

  it("listOrdered: los de sistema primero y luego por nombre", async () => {
    await enA(async () => {
      await repo.create(rol("b", { name: "Beta" }));
      await repo.create(rol("a", { name: "Alfa" }));
      await repo.create(rol("z", { name: "Zeta", isSystem: true }));
      expect((await repo.listOrdered()).map((r) => r.name)).toEqual([
        "Zeta",
        "Alfa",
        "Beta",
      ]);
    });
  });

  it("update escribe solo lo provisto; null si no existe; deleteById borra", async () => {
    const r = await enA(() => repo.create(rol("x")));
    await enA(async () => {
      const u = await repo.update(r.id, {
        permissions: ["c.d"],
        permissionsCustomized: true,
      });
      expect(u).toMatchObject({
        name: "X",
        permissions: ["c.d"],
        permissionsCustomized: true,
      });
      await expect(
        repo.update("0".repeat(24), { name: "n" }),
      ).resolves.toBeNull();
      await repo.deleteById(r.id);
      await expect(repo.findById(r.id)).resolves.toBeNull();
    });
  });

  it("insertSystemRoleIfMissing nunca pisa uno existente y tolera la carrera", async () => {
    await enA(async () => {
      await repo.create(rol("owner", { name: "Mío", permissions: ["solo"] }));
      await repo.insertSystemRoleIfMissing(
        rol("owner", { name: "Dueño", permissions: ["todo"] }),
      );
      expect(await repo.findByKey("owner")).toMatchObject({
        name: "Mío",
        permissions: ["solo"],
        isSystem: false,
      });
      await Promise.all([
        repo.insertSystemRoleIfMissing(rol("admin")),
        repo.insertSystemRoleIfMissing(rol("admin")),
      ]);
      expect(await repo.findByKey("admin")).toMatchObject({ isSystem: true });
      expect(
        (await repo.listOrdered()).filter((r) => r.key === "admin"),
      ).toHaveLength(1);
    });
  });

  it("upsertSystemRole refresca todo salvo permissionsCustomized", async () => {
    await enA(async () => {
      const r = await repo.create(rol("owner", { permissions: ["viejo"] }));
      await repo.update(r.id, { permissionsCustomized: true });
      await repo.upsertSystemRole(
        rol("owner", {
          name: "Dueño",
          description: "d",
          permissions: ["nuevo"],
        }),
      );
      expect(await repo.findByKey("owner")).toMatchObject({
        id: r.id,
        name: "Dueño",
        description: "d",
        permissions: ["nuevo"],
        isSystem: true,
        permissionsCustomized: true,
      });
      await repo.upsertSystemRole(rol("nuevo-rol"));
      expect(await repo.keyExists("nuevo-rol")).toBe(true);
    });
  });

  it("aislamiento: la empresa B no ve ni modifica los roles de A", async () => {
    const r = await enA(() => repo.create(rol("x")));
    await enB(async () => {
      expect(await repo.listOrdered()).toEqual([]);
      await expect(repo.findById(r.id)).resolves.toBeNull();
      await expect(repo.findByKey("x")).resolves.toBeNull();
      await expect(repo.update(r.id, { name: "Hackeado" })).resolves.toBeNull();
      await repo.deleteById(r.id);
      await repo.upsertSystemRole(rol("x", { name: "De B" })); // crea el suyo, no pisa el de A
    });
    await enA(async () => expect((await repo.findById(r.id))?.name).toBe("X"));
  });
});
