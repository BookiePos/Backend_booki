import { Injectable } from "@nestjs/common";
import { and, eq, sql } from "drizzle-orm";
import { nuevoId } from "../../../../shared/db/ids";
import { PostgresService } from "../../../../shared/db/postgres.module";
import type { DirectoryEntry } from "../../domain/business";
import type { DirectoryRepository } from "../../domain/repositories/directory.repository";
import { directorioEmpresas } from "./control.schema";

type Fila = typeof directorioEmpresas.$inferSelect;

function toEntry(f: Fila): DirectoryEntry {
  return {
    id: f.id,
    email: f.email,
    username: f.username ?? undefined,
    businessId: f.businessId,
    dbName: f.dbName,
  };
}

// Mongoose guardaba y comparaba email y username en minúsculas y sin espacios.
const norm = (s: string) => s.trim().toLowerCase();

/** Directorio global email/username → empresa (plano de control). */
@Injectable()
export class DirectoryPgRepository implements DirectoryRepository {
  constructor(private readonly pg: PostgresService) {}

  async findByEmail(email: string): Promise<DirectoryEntry | null> {
    const [f] = await this.pg.control((tx) =>
      tx
        .select()
        .from(directorioEmpresas)
        .where(eq(directorioEmpresas.email, norm(email)))
        .limit(1),
    );
    return f ? toEntry(f) : null;
  }

  async findByUsername(username: string): Promise<DirectoryEntry | null> {
    const [f] = await this.pg.control((tx) =>
      tx
        .select()
        .from(directorioEmpresas)
        .where(eq(directorioEmpresas.username, norm(username)))
        .limit(1),
    );
    return f ? toEntry(f) : null;
  }

  async emailExists(email: string): Promise<boolean> {
    return (await this.findByEmail(email)) !== null;
  }

  async usernameExists(username: string): Promise<boolean> {
    return (await this.findByUsername(username)) !== null;
  }

  async upsertLink(
    email: string,
    businessId: string,
    dbName: string,
    username?: string,
  ): Promise<void> {
    const correo = norm(email);
    const nombre = username ? norm(username) : undefined;
    await this.pg.control((tx) =>
      tx
        .insert(directorioEmpresas)
        .values({
          id: nuevoId(),
          email: correo,
          businessId,
          dbName,
          username: nombre,
        })
        .onConflictDoUpdate({
          target: directorioEmpresas.email,
          // Como `$set` de Mongo: el username solo se escribe si llegó uno.
          set: {
            businessId,
            dbName,
            ...(nombre ? { username: nombre } : {}),
            updatedAt: sql`now()`,
          },
        }),
    );
  }

  async unlink(email: string, businessId: string): Promise<void> {
    await this.pg.control((tx) =>
      tx
        .delete(directorioEmpresas)
        .where(
          and(
            eq(directorioEmpresas.email, norm(email)),
            eq(directorioEmpresas.businessId, businessId),
          ),
        ),
    );
  }
}
