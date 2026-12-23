import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  basePrueba,
  type BasePrueba,
} from "../../../../shared/db/testing/base-prueba.test";
import {
  dbNameForBusiness,
  TenantContext,
} from "../../../../shared/tenancy/tenant-context";
import type { NewUser } from "../../domain/auth-records";
import { UserPgRepository } from "./user.pg-repository";

const A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const SEDE = "cccccccccccccccccccccccc";
const enA = <T>(fn: () => Promise<T>) =>
  TenantContext.run({ businessId: A, dbName: dbNameForBusiness(A) }, fn);
const enB = <T>(fn: () => Promise<T>) =>
  TenantContext.run({ businessId: B, dbName: dbNameForBusiness(B) }, fn);

/**
 * El listado de usuarios NUNCA lleva el hash de la contraseña, y las ediciones
 * solo tocan lo que se pasa: renombrar no puede pisar la contraseña ni el rol.
 */
describe("UserPgRepository", () => {
  let base: BasePrueba;
  let repo: UserPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new UserPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nuevo = (extra: Partial<NewUser> = {}): NewUser => ({
    email: "Ana@X.com",
    passwordHash: "secreto",
    name: "Ana",
    role: "cashier",
    extraPermissions: [],
    sedeIds: [SEDE],
    ...extra,
  });

  it("create normaliza y se busca por id, email y username", async () => {
    const u = await enA(() => repo.create(nuevo({ username: "AnaP" })));
    expect(u).toMatchObject({
      email: "ana@x.com",
      username: "anap",
      role: "cashier",
      active: true,
      sedeIds: [SEDE],
    });
    expect(u.id).toMatch(/^[0-9a-f]{24}$/);
    expect(u.createdAt).toBeInstanceOf(Date);
    await enA(async () => {
      await expect(repo.findById(u.id)).resolves.toMatchObject({
        email: "ana@x.com",
      });
      await expect(repo.findByEmail("ANA@x.com")).resolves.toMatchObject({
        id: u.id,
      });
      await expect(repo.findByUsername("anap")).resolves.toMatchObject({
        id: u.id,
      });
      await expect(repo.findByEmail("otro@x.com")).resolves.toBeNull();
    });
  });

  it("el listado excluye passwordHash", async () => {
    await enA(() => repo.create(nuevo()));
    const lista = await enA(() => repo.list());
    expect(lista).toHaveLength(1);
    expect(lista[0]).not.toHaveProperty("passwordHash");
    expect(lista[0]!.sedeIds).toEqual([SEDE]);
  });

  it("los conteos por rol distinguen activos de todos", async () => {
    await enA(async () => {
      const a = await repo.create(nuevo({ email: "a@x.com", role: "owner" }));
      await repo.create(nuevo({ email: "b@x.com", role: "owner" }));
      await repo.create(nuevo({ email: "c@x.com", role: "cashier" }));
      await repo.update(a.id, { active: false });
      expect(await repo.count()).toBe(3);
      expect(await repo.countByRole("owner")).toBe(2);
      expect(await repo.countActiveByRole("owner")).toBe(1);
    });
  });

  it("update escribe solo los campos provistos", async () => {
    const u = await enA(() => repo.create(nuevo()));
    const otra = "dddddddddddddddddddddddd";
    await enA(async () => {
      const r = await repo.update(u.id, { name: "Ana María" });
      expect(r).toMatchObject({
        name: "Ana María",
        passwordHash: "secreto",
        role: "cashier",
      });
      const s = await repo.update(u.id, {
        sedeIds: [otra],
        extraPermissions: ["x.y"],
        passwordHash: "nuevo",
      });
      expect(s).toMatchObject({
        sedeIds: [otra],
        extraPermissions: ["x.y"],
        passwordHash: "nuevo",
        name: "Ana María",
      });
      await expect(repo.update(u.id, {})).resolves.toMatchObject({ id: u.id });
      await expect(
        repo.update("0".repeat(24), { active: false }),
      ).resolves.toBeNull();
    });
  });

  it("email y username son únicos por empresa, no entre empresas", async () => {
    await enA(() => repo.create(nuevo({ username: "ana" })));
    await enA(async () => {
      await expect(
        repo.create(nuevo({ email: "ANA@x.com", username: "otro" })),
      ).rejects.toThrow();
      await expect(
        repo.create(nuevo({ email: "z@x.com", username: "ana" })),
      ).rejects.toThrow();
      // sin username dos usuarios no chocan
      await repo.create(nuevo({ email: "p@x.com" }));
      await repo.create(nuevo({ email: "q@x.com" }));
    });
    await expect(
      enB(() => repo.create(nuevo({ username: "ana" }))),
    ).resolves.toBeDefined();
  });

  it("aislamiento: la empresa B no ve ni modifica a los usuarios de A", async () => {
    const u = await enA(() => repo.create(nuevo({ role: "owner" })));
    await enB(async () => {
      await expect(repo.findById(u.id)).resolves.toBeNull();
      await expect(repo.findByEmail("ana@x.com")).resolves.toBeNull();
      expect(await repo.list()).toEqual([]);
      expect(await repo.count()).toBe(0);
      expect(await repo.countByRole("owner")).toBe(0);
      await expect(repo.update(u.id, { name: "Hackeado" })).resolves.toBeNull();
    });
    await enA(async () =>
      expect((await repo.findById(u.id))?.name).toBe("Ana"),
    );
  });

  it("sin empresa en el contexto se niega a consultar", async () => {
    await expect(repo.findById("0".repeat(24))).rejects.toThrow(/empresa/);
  });

  it("un correo, una contraseña, un nombre o un rol en blanco se rechaza como en Mongoose", async () => {
    await enA(async () => {
      for (const campo of ["email", "passwordHash", "name", "role"] as const) {
        await expect(repo.create(nuevo({ [campo]: "" }))).rejects.toBeInstanceOf(Error);
      }
    });
  });
});
