import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  basePrueba,
  type BasePrueba,
} from "../../../../shared/db/testing/base-prueba.test";
import { loginFallos } from "../../../control/infrastructure/postgres/control.schema";
import { IntentosLoginPgRepository } from "./intentos-login.pg-repository";

describe("IntentosLoginPgRepository · contador en ventana", () => {
  let base: BasePrueba;
  let repo: IntentosLoginPgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new IntentosLoginPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  it("sin fallos no hay ventana", async () => {
    await expect(repo.ventanaVigente("a@x.com")).resolves.toBeNull();
  });

  it("el primer fallo abre la ventana y los siguientes suman sin moverla", async () => {
    await repo.contarFallo("a@x.com", 60_000);
    const primera = await repo.ventanaVigente("a@x.com");
    expect(primera?.hits).toBe(1);
    expect(primera!.hasta.getTime()).toBeGreaterThan(Date.now());
    await repo.contarFallo("a@x.com", 60_000);
    await repo.contarFallo("a@x.com", 60_000);
    const tercera = await repo.ventanaVigente("a@x.com");
    expect(tercera?.hits).toBe(3);
    expect(tercera?.hasta).toEqual(primera?.hasta);
  });

  it("fallos simultáneos no se pierden", async () => {
    await Promise.all(
      Array.from({ length: 8 }, () => repo.contarFallo("a@x.com", 60_000)),
    );
    expect((await repo.ventanaVigente("a@x.com"))?.hits).toBe(8);
  });

  it("una ventana vencida no se ve y el siguiente fallo abre otra con 1", async () => {
    await repo.contarFallo("a@x.com", 60_000);
    await repo.contarFallo("a@x.com", 60_000);
    await base.db
      .update(loginFallos)
      .set({ hasta: new Date(Date.now() - 1000) })
      .where(eq(loginFallos.id, "a@x.com"));
    await expect(repo.ventanaVigente("a@x.com")).resolves.toBeNull();
    await repo.contarFallo("a@x.com", 60_000);
    expect((await repo.ventanaVigente("a@x.com"))?.hits).toBe(1);
  });

  it("cada llave lleva su propio contador y borrar reinicia solo la suya", async () => {
    await repo.contarFallo("a@x.com", 60_000);
    await repo.contarFallo("b@x.com", 60_000);
    await repo.borrar("a@x.com");
    await expect(repo.ventanaVigente("a@x.com")).resolves.toBeNull();
    expect((await repo.ventanaVigente("b@x.com"))?.hits).toBe(1);
  });
});
