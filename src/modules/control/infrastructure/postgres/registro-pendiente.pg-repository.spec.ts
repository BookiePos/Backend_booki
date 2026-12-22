import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  basePrueba,
  type BasePrueba,
} from "../../../../shared/db/testing/base-prueba.test";
import { RegistroPendientePgRepository } from "./registro-pendiente.pg-repository";

/**
 * Los candados del alta pendiente: un solo enlace vivo por correo (índice único
 * parcial) y reclamo atómico para que un enlace cree una sola empresa.
 */
describe("RegistroPendientePgRepository · candados", () => {
  let base: BasePrueba;
  let repo: RegistroPendientePgRepository;

  beforeAll(async () => {
    base = await basePrueba();
    repo = new RegistroPendientePgRepository(base.servicio);
  }, 60_000);
  afterEach(() => base.vaciar());
  afterAll(() => base.cerrar());

  const ahora = new Date("2026-12-13T10:00:00Z");
  const futuro = new Date("2030-01-01T00:00:00Z");
  const confirmacion = {
    tokenHash: "h",
    datos: { businessName: "X" },
    passwordHash: "bc",
    expiresAt: futuro,
    ultimoEnvioAt: new Date("2026-12-13T09:00:00Z"),
    envios: 1,
    envioDiaInicio: new Date("2026-12-13T09:00:00Z"),
  };

  it("reemplazar la confirmación hace upsert, reinicia intentos y suelta la marca", async () => {
    await expect(
      repo.reemplazarConfirmacion("A@b.co", confirmacion),
    ).resolves.toBe(true);
    const [r] = await repo.findByEmail("a@b.co");
    expect(r).toMatchObject({
      tipo: "confirmacion",
      tokenHash: "h",
      datos: { businessName: "X" },
      intentosFallidos: 0,
    });

    const reclamada = await repo.reclamar(
      "h",
      ahora,
      new Date("2026-12-13T09:55:00Z"),
    );
    await repo.registrarIntentoFallido(reclamada!.id, "h");
    await expect(
      repo.reemplazarConfirmacion("a@b.co", {
        ...confirmacion,
        tokenHash: "h2",
      }),
    ).resolves.toBe(true);
    const todos = await repo.findByEmail("a@b.co");
    expect(todos).toHaveLength(1); // un solo enlace vivo por correo
    expect(todos[0]).toMatchObject({ tokenHash: "h2", intentosFallidos: 0 });
    expect(todos[0]!.consumiendoAt).toBeUndefined();
  });

  it("dos reemplazos simultáneos del mismo correo dejan una sola confirmación", async () => {
    const r = await Promise.all([
      repo.reemplazarConfirmacion("a@b.co", {
        ...confirmacion,
        tokenHash: "x1",
      }),
      repo.reemplazarConfirmacion("a@b.co", {
        ...confirmacion,
        tokenHash: "x2",
      }),
    ]);
    expect(r.every((v) => typeof v === "boolean")).toBe(true);
    expect(await repo.findByEmail("a@b.co")).toHaveLength(1);
  });

  it("el aviso convive con la confirmación y se actualiza por upsert", async () => {
    await repo.reemplazarConfirmacion("a@b.co", confirmacion);
    const aviso = {
      ultimoEnvioAt: ahora,
      envios: 1,
      envioDiaInicio: ahora,
      expiresAt: futuro,
    };
    await repo.upsertAviso("a@b.co", aviso);
    await repo.upsertAviso("a@b.co", { ...aviso, envios: 2 });
    const todos = await repo.findByEmail("a@b.co");
    expect(todos.map((x) => x.tipo).sort()).toEqual(["aviso", "confirmacion"]);
    expect(todos.find((x) => x.tipo === "aviso")?.envios).toBe(2);
  });

  it("la confirmación vigente se busca por correo y por token, y solo si no venció", async () => {
    await repo.reemplazarConfirmacion("a@b.co", {
      ...confirmacion,
      expiresAt: new Date("2026-12-13T10:30:00Z"),
    });
    await expect(
      repo.findConfirmacionVigente("a@b.co", ahora),
    ).resolves.toMatchObject({ tokenHash: "h" });
    await expect(
      repo.findConfirmacionPorToken("h", ahora),
    ).resolves.toMatchObject({ email: "a@b.co" });
    const tarde = new Date("2026-12-13T11:00:00Z");
    await expect(
      repo.findConfirmacionVigente("a@b.co", tarde),
    ).resolves.toBeNull();
    await expect(repo.findConfirmacionPorToken("h", tarde)).resolves.toBeNull();
  });

  it("reclamar solo toma enlaces sin marca o con la marca vencida, y es atómico", async () => {
    await repo.reemplazarConfirmacion("a@b.co", confirmacion);
    const vence = new Date("2026-12-13T09:55:00Z");
    const primeras = await Promise.all([
      repo.reclamar("h", ahora, vence),
      repo.reclamar("h", ahora, vence),
    ]);
    expect(primeras.filter(Boolean)).toHaveLength(1);
    expect(primeras.find(Boolean)?.consumiendoAt).toEqual(ahora);
    // marca vigente: nadie más puede reclamar
    await expect(
      repo.reclamar("h", new Date("2026-12-13T10:01:00Z"), vence),
    ).resolves.toBeNull();
    // la marca venció (venceAntesDe posterior a ella): se puede reclamar otra vez
    await expect(
      repo.reclamar(
        "h",
        new Date("2026-12-13T10:10:00Z"),
        new Date("2026-12-13T10:05:00Z"),
      ),
    ).resolves.not.toBeNull();
    await expect(repo.reclamar("otro", ahora, vence)).resolves.toBeNull();
  });

  it("soltar quita solo la marca de consumo", async () => {
    await repo.reemplazarConfirmacion("a@b.co", confirmacion);
    const r = await repo.reclamar("h", ahora, new Date("2026-12-13T09:55:00Z"));
    await repo.soltar(r!.id);
    const [despues] = await repo.findByEmail("a@b.co");
    expect(despues!.consumiendoAt).toBeUndefined();
    expect(despues!.tokenHash).toBe("h");
  });

  it("rotar el token va condicionado al token leído: el segundo reenvío pierde", async () => {
    await repo.reemplazarConfirmacion("a@b.co", confirmacion);
    const [p] = await repo.findByEmail("a@b.co");
    const cambios = (tokenHash: string) => ({
      tokenHash,
      ultimoEnvioAt: ahora,
      envios: 2,
      envioDiaInicio: ahora,
    });
    await expect(repo.rotarToken(p!.id, "h", cambios("nuevo"))).resolves.toBe(
      true,
    );
    await expect(repo.rotarToken(p!.id, "h", cambios("n2"))).resolves.toBe(
      false,
    );
    expect((await repo.findByEmail("a@b.co"))[0]).toMatchObject({
      tokenHash: "nuevo",
      envios: 2,
    });
  });

  it("el intento fallido se suma y devuelve el total; null si ya no existe", async () => {
    await repo.reemplazarConfirmacion("a@b.co", confirmacion);
    const [p] = await repo.findByEmail("a@b.co");
    await expect(repo.registrarIntentoFallido(p!.id, "h")).resolves.toBe(1);
    await expect(repo.registrarIntentoFallido(p!.id, "h")).resolves.toBe(2);
    await expect(
      repo.registrarIntentoFallido(p!.id, "otro-token"),
    ).resolves.toBeNull();
  });

  it("eliminar solo borra si el token sigue siendo el mismo", async () => {
    await repo.reemplazarConfirmacion("a@b.co", confirmacion);
    const [p] = await repo.findByEmail("a@b.co");
    await repo.eliminar(p!.id, "otro");
    expect(await repo.findByEmail("a@b.co")).toHaveLength(1);
    await repo.eliminar(p!.id, "h");
    expect(await repo.findByEmail("a@b.co")).toHaveLength(0);
  });
});
