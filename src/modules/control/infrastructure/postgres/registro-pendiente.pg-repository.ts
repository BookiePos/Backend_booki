import { Injectable } from "@nestjs/common";
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { nuevoId } from "../../../../shared/db/ids";
import { PostgresService } from "../../../../shared/db/postgres.module";
import type { RegistroPendienteRecord } from "../../domain/business";
import type {
  AvisoPendiente,
  ConfirmacionPendiente,
  RegistroPendienteRepository,
} from "../../domain/repositories/registro-pendiente.repository";
import { registrosPendientes as t } from "./control.schema";

type Fila = typeof t.$inferSelect;

function toRecord(f: Fila): RegistroPendienteRecord {
  return {
    id: f.id,
    email: f.email,
    tipo: f.tipo,
    tokenHash: f.tokenHash ?? undefined,
    datos: f.datos ?? undefined,
    passwordHash: f.passwordHash ?? undefined,
    expiresAt: f.expiresAt,
    ultimoEnvioAt: f.ultimoEnvioAt ?? undefined,
    envios: f.envios ?? undefined,
    envioDiaInicio: f.envioDiaInicio ?? undefined,
    intentosFallidos: f.intentosFallidos ?? undefined,
    consumiendoAt: f.consumiendoAt ?? undefined,
  };
}

const norm = (s: string) => s.trim().toLowerCase();
const esDuplicado = (err: unknown) =>
  [
    (err as { code?: string }).code,
    (err as { cause?: { code?: string } }).cause?.code,
  ].includes("23505");

/**
 * Altas pendientes de confirmar el correo (plano de control). Conserva los
 * candados: índice único parcial por correo (un enlace vivo) y `update … where`
 * condicionado al token y a la marca `consumiendoAt`.
 */
@Injectable()
export class RegistroPendientePgRepository implements RegistroPendienteRepository {
  constructor(private readonly pg: PostgresService) {}

  async findByEmail(email: string): Promise<RegistroPendienteRecord[]> {
    const filas = await this.pg.control((tx) =>
      tx
        .select()
        .from(t)
        .where(eq(t.email, norm(email))),
    );
    return filas.map(toRecord);
  }

  async findConfirmacionVigente(
    email: string,
    ahora: Date,
  ): Promise<RegistroPendienteRecord | null> {
    const [f] = await this.pg.control((tx) =>
      tx
        .select()
        .from(t)
        .where(
          and(
            eq(t.email, norm(email)),
            eq(t.tipo, "confirmacion"),
            gt(t.expiresAt, ahora),
          ),
        )
        .limit(1),
    );
    return f ? toRecord(f) : null;
  }

  async findConfirmacionPorToken(
    tokenHash: string,
    ahora: Date,
  ): Promise<RegistroPendienteRecord | null> {
    const [f] = await this.pg.control((tx) =>
      tx
        .select()
        .from(t)
        .where(
          and(
            eq(t.tokenHash, tokenHash),
            eq(t.tipo, "confirmacion"),
            gt(t.expiresAt, ahora),
          ),
        )
        .limit(1),
    );
    return f ? toRecord(f) : null;
  }

  async upsertAviso(email: string, aviso: AvisoPendiente): Promise<void> {
    const valores = {
      ultimoEnvioAt: aviso.ultimoEnvioAt,
      envios: aviso.envios,
      envioDiaInicio: aviso.envioDiaInicio,
      expiresAt: aviso.expiresAt,
    };
    await this.pg.control((tx) =>
      tx
        .insert(t)
        .values({
          id: nuevoId(),
          email: norm(email),
          tipo: "aviso",
          ...valores,
        })
        .onConflictDoUpdate({
          target: t.email,
          targetWhere: sql`${t.tipo} = 'aviso'`,
          set: { ...valores, updatedAt: sql`now()` },
        }),
    );
  }

  async reemplazarConfirmacion(
    email: string,
    datos: ConfirmacionPendiente,
  ): Promise<boolean> {
    const valores = {
      tokenHash: datos.tokenHash,
      datos: datos.datos,
      passwordHash: datos.passwordHash,
      expiresAt: datos.expiresAt,
      ultimoEnvioAt: datos.ultimoEnvioAt,
      envios: datos.envios,
      envioDiaInicio: datos.envioDiaInicio,
      intentosFallidos: 0,
      consumiendoAt: null, // `$unset: { consumiendoAt }` de Mongo
    };
    try {
      await this.pg.control((tx) =>
        tx
          .insert(t)
          .values({
            id: nuevoId(),
            email: norm(email),
            tipo: "confirmacion",
            ...valores,
          })
          .onConflictDoUpdate({
            target: t.email,
            targetWhere: sql`${t.tipo} = 'confirmacion'`,
            set: { ...valores, updatedAt: sql`now()` },
          }),
      );
      return true;
    } catch (err) {
      // `on conflict` ya absorbe la carrera; esto cubre otra violación única (23505).
      if (esDuplicado(err)) return false;
      throw err;
    }
  }

  async rotarToken(
    id: string,
    tokenHashActual: string,
    cambios: {
      tokenHash: string;
      ultimoEnvioAt: Date;
      envios: number;
      envioDiaInicio: Date;
    },
  ): Promise<boolean> {
    const filas = await this.pg.control((tx) =>
      tx
        .update(t)
        .set(cambios)
        .where(and(eq(t.id, id), eq(t.tokenHash, tokenHashActual)))
        .returning({ id: t.id }),
    );
    return filas.length > 0;
  }

  async registrarIntentoFallido(
    id: string,
    tokenHash: string,
  ): Promise<number | null> {
    const [f] = await this.pg.control((tx) =>
      tx
        .update(t)
        .set({ intentosFallidos: sql`coalesce(${t.intentosFallidos}, 0) + 1` })
        .where(and(eq(t.id, id), eq(t.tokenHash, tokenHash)))
        .returning({ intentos: t.intentosFallidos }),
    );
    return f ? (f.intentos ?? 0) : null;
  }

  async eliminar(id: string, tokenHash: string): Promise<void> {
    await this.pg.control((tx) =>
      tx.delete(t).where(and(eq(t.id, id), eq(t.tokenHash, tokenHash))),
    );
  }

  async reclamar(
    tokenHash: string,
    ahora: Date,
    venceAntesDe: Date,
  ): Promise<RegistroPendienteRecord | null> {
    const [f] = await this.pg.control((tx) =>
      tx
        .update(t)
        .set({ consumiendoAt: ahora })
        .where(
          and(
            eq(t.tokenHash, tokenHash),
            eq(t.tipo, "confirmacion"),
            gt(t.expiresAt, ahora),
            or(isNull(t.consumiendoAt), lt(t.consumiendoAt, venceAntesDe)),
          ),
        )
        .returning(),
    );
    return f ? toRecord(f) : null;
  }

  async soltar(id: string): Promise<void> {
    await this.pg.control((tx) =>
      tx.update(t).set({ consumiendoAt: null }).where(eq(t.id, id)),
    );
  }
}
