import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  basePrueba,
  type BasePrueba,
} from "../../../../shared/db/testing/base-prueba.test";
import { BusinessPgRepository } from "./business.pg-repository";
import { businesses } from "./control.schema";

/**
 * Los candados del cupo viven en una sola sentencia `update … where`: aquí se
 * comprueba contra un Postgres real, incluida la carrera de peticiones paralelas.
 */
describe("BusinessPgRepository · operaciones atómicas de cupo", () => {
  let base: BasePrueba;
  let repo: BusinessPgRepository;
  let id: string;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new BusinessPgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const nueva = async () =>
    repo.create({
      name: " Tienda ",
      nit: "900",
      plan: "punto",
      tipoNegocio: "retail",
      status: "trial",
      ownerEmail: "Dueno@X.com ",
    });
  const fila = async () =>
    (await base.db.select().from(businesses).where(eq(businesses.id, id)))[0]!;

  it("create asigna id y deriva dbName; normaliza el correo del dueño", async () => {
    const b = await nueva();
    expect(b.id).toMatch(/^[0-9a-f]{24}$/);
    expect(b.dbName).toBe(`biz_${b.id}`);
    expect(b.ownerEmail).toBe("dueno@x.com");
    expect(b.name).toBe("Tienda");
    expect(b.docsThisMonth).toBe(0);
    expect(b.docCreditPayments).toEqual([]);
    expect(b.trialEndsAt).toBeUndefined();
    await expect(repo.findById(b.id)).resolves.toMatchObject({
      id: b.id,
      nit: "900",
    });
    await expect(repo.findById("0".repeat(24))).resolves.toBeNull();
  });

  it("existsByNit, listActive (trial y active) y deleteById", async () => {
    const a = await nueva();
    const s = await nueva();
    await repo.updatePlan(s.id, { status: "suspended" });
    await expect(repo.existsByNit("900")).resolves.toBe(true);
    await expect(repo.existsByNit("111")).resolves.toBe(false);
    expect((await repo.listActive()).map((x) => x.id)).toEqual([a.id]);
    await repo.deleteById(a.id);
    await expect(repo.findById(a.id)).resolves.toBeNull();
  });

  it("updatePlan sin campos no escribe; con campos solo toca los provistos; null si no existe", async () => {
    id = (await nueva()).id;
    const intacta = await repo.updatePlan(id, {});
    expect(intacta?.plan).toBe("punto");
    const r = await repo.updatePlan(id, { status: "suspended" });
    expect(r).toMatchObject({ status: "suspended", plan: "punto" });
    const conAddOns = await repo.updatePlan(id, {
      plan: "negocio",
      addOns: { nomina: true } as never,
    });
    expect(conAddOns).toMatchObject({
      plan: "negocio",
      status: "suspended",
      addOns: { nomina: true },
    });
    await expect(
      repo.updatePlan("0".repeat(24), { status: "active" }),
    ).resolves.toBeNull();
  });

  it("el cupo mensual se reclama hasta el tope y no más, también en paralelo", async () => {
    id = (await nueva()).id;
    const resultados = await Promise.all(
      Array.from({ length: 6 }, () => repo.takeMonthlyDocument(id, 4)),
    );
    expect(resultados.filter(Boolean)).toHaveLength(4);
    expect((await fila()).docsThisMonth).toBe(4);
    await expect(repo.takeMonthlyDocument(id, 4)).resolves.toBe(false);
  });

  it("un crédito comprado solo se gasta si hay saldo, y cuenta como documento del mes", async () => {
    id = (await nueva()).id;
    await expect(repo.takeDocCredit(id)).resolves.toBe(false);
    await repo.addDocCredits(id, 2, "pay1");
    await expect(repo.takeDocCredit(id)).resolves.toBe(true);
    const f = await fila();
    expect(f.docCredits).toBe(1);
    expect(f.docsThisMonth).toBe(1);
  });

  it("las lecturas por foto llevan su propio contador y su propio tope", async () => {
    id = (await nueva()).id;
    await expect(repo.takeScan(id, 1)).resolves.toBe(true);
    await expect(repo.takeScan(id, 1)).resolves.toBe(false);
    const f = await fila();
    expect(f.scansThisMonth).toBe(1);
    expect(f.docsThisMonth).toBe(0);
  });

  it("el reinicio mensual solo actúa si el período guardado es distinto", async () => {
    id = (await nueva()).id;
    await repo.resetDocsPeriodIfChanged(id, "2026-12");
    await repo.takeMonthlyDocument(id, 10);
    await repo.resetDocsPeriodIfChanged(id, "2026-12"); // mismo mes: no reinicia
    expect((await fila()).docsThisMonth).toBe(1);
    await repo.resetDocsPeriodIfChanged(id, "2027-01");
    expect(await fila()).toMatchObject({
      docsPeriod: "2027-01",
      docsThisMonth: 0,
    });

    await repo.resetScansPeriodIfChanged(id, "2027-01");
    await repo.takeScan(id, 10);
    await repo.resetScansPeriodIfChanged(id, "2027-01");
    expect((await fila()).scansThisMonth).toBe(1);
    await repo.resetScansPeriodIfChanged(id, "2027-02");
    expect(await fila()).toMatchObject({
      scansPeriod: "2027-02",
      scansThisMonth: 0,
    });
  });

  it("acreditar un paquete es idempotente por pago", async () => {
    id = (await nueva()).id;
    await repo.addDocCredits(id, 500, "pay1");
    await repo.addDocCredits(id, 500, "pay1");
    await repo.addDocCredits(id, 100, "pay2");
    const f = await fila();
    expect(f.docCredits).toBe(600);
    expect(f.docCreditPayments).toEqual(["pay1", "pay2"]);
  });

  it("devolver un documento mensual exige seguir en el mismo mes y no baja de cero", async () => {
    id = (await nueva()).id;
    await repo.resetDocsPeriodIfChanged(id, "2026-12");
    await repo.refundMonthlyDocument(id, "2026-12"); // en 0: no baja
    expect((await fila()).docsThisMonth).toBe(0);
    await repo.takeMonthlyDocument(id, 10);
    await repo.refundMonthlyDocument(id, "2026-11"); // otro mes: no toca
    expect((await fila()).docsThisMonth).toBe(1);
    await repo.refundMonthlyDocument(id, "2026-12");
    expect((await fila()).docsThisMonth).toBe(0);
  });

  it("devolver un crédito suma saldo y descuenta el mes sin bajar de cero", async () => {
    id = (await nueva()).id;
    await repo.resetDocsPeriodIfChanged(id, "2026-12");
    await repo.refundDocCredit(id, "2026-12");
    expect(await fila()).toMatchObject({ docCredits: 1, docsThisMonth: 0 });
    await repo.takeMonthlyDocument(id, 10);
    await repo.refundDocCredit(id, "2026-12");
    expect(await fila()).toMatchObject({ docCredits: 2, docsThisMonth: 0 });
    await repo.takeMonthlyDocument(id, 10);
    await repo.refundDocCredit(id, "2026-11"); // otro mes: el uso del mes no cambia
    expect(await fila()).toMatchObject({ docCredits: 3, docsThisMonth: 1 });
  });

  it("un nombre o un correo del dueño en blanco se rechaza como en Mongoose", async () => {
    const base0 = {
      nit: "900",
      plan: "punto" as const,
      tipoNegocio: "retail" as const,
      status: "trial" as const,
      ownerEmail: "dueno@x.com",
    };
    await expect(repo.create({ ...base0, name: "" })).rejects.toBeInstanceOf(Error);
    await expect(
      repo.create({ ...base0, name: "Tienda", ownerEmail: "" }),
    ).rejects.toBeInstanceOf(Error);
  });
});
