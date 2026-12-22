import { Injectable } from "@nestjs/common";
import { and, asc, desc, eq } from "drizzle-orm";
import { nuevoId } from "../../../../shared/db/ids";
import { PostgresService } from "../../../../shared/db/postgres.module";
import { empresaParaConsulta } from "../../../../shared/db/tenancy";
import { filaInsertada } from "../../../control/infrastructure/postgres/filas";
import type { NewRole, RolePatch, RoleRecord } from "../../domain/auth-records";
import type { RoleRepository } from "../../domain/repositories/role.repository";
import { roles } from "./core-auth.schema";

type Fila = typeof roles.$inferSelect;

function toRoleRecord(f: Fila): RoleRecord {
  return {
    id: f.id,
    key: f.key,
    name: f.name,
    description: f.description,
    permissions: f.permissions,
    isSystem: f.isSystem,
    permissionsCustomized: f.permissionsCustomized,
  };
}

// La clave del rol se guardaba y buscaba en minúsculas y sin espacios (Mongoose).
const norm = (s: string) => s.trim().toLowerCase();

/** Roles de la empresa activa (`tenantTx` + filtro `business_id`). */
@Injectable()
export class RolePgRepository implements RoleRepository {
  constructor(private readonly pg: PostgresService) {}

  async listOrdered(): Promise<RoleRecord[]> {
    const b = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(roles)
        .where(eq(roles.businessId, b))
        .orderBy(desc(roles.isSystem), asc(roles.name), asc(roles.id)),
    );
    return filas.map(toRoleRecord);
  }

  async findById(id: string): Promise<RoleRecord | null> {
    const b = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(roles)
        .where(and(eq(roles.businessId, b), eq(roles.id, id)))
        .limit(1),
    );
    return f ? toRoleRecord(f) : null;
  }

  async findByKey(key: string): Promise<RoleRecord | null> {
    const b = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(roles)
        .where(and(eq(roles.businessId, b), eq(roles.key, norm(key))))
        .limit(1),
    );
    return f ? toRoleRecord(f) : null;
  }

  async keyExists(key: string): Promise<boolean> {
    return (await this.findByKey(key)) !== null;
  }

  async create(input: NewRole): Promise<RoleRecord> {
    const b = empresaParaConsulta();
    const f = filaInsertada(
      await this.pg.tenantTx((tx) =>
        tx
          .insert(roles)
          .values({
            id: nuevoId(),
            businessId: b,
            key: norm(input.key),
            name: input.name.trim(),
            description: input.description,
            permissions: input.permissions,
            isSystem: input.isSystem,
          })
          .returning(),
      ),
    );
    return toRoleRecord(f);
  }

  async update(id: string, patch: RolePatch): Promise<RoleRecord | null> {
    const set: Partial<typeof roles.$inferInsert> = {};
    if (patch.name !== undefined) set.name = patch.name.trim();
    if (patch.description !== undefined) set.description = patch.description;
    if (patch.permissions !== undefined) set.permissions = patch.permissions;
    if (patch.permissionsCustomized !== undefined)
      set.permissionsCustomized = patch.permissionsCustomized;
    if (patch.isSystem !== undefined) set.isSystem = patch.isSystem;
    if (Object.keys(set).length === 0) return this.findById(id);
    const b = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .update(roles)
        .set(set)
        .where(and(eq(roles.businessId, b), eq(roles.id, id)))
        .returning(),
    );
    return f ? toRoleRecord(f) : null;
  }

  async deleteById(id: string): Promise<void> {
    const b = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx.delete(roles).where(and(eq(roles.businessId, b), eq(roles.id, id))),
    );
  }

  async insertSystemRoleIfMissing(input: NewRole): Promise<void> {
    const b = empresaParaConsulta();
    // `on conflict do nothing`: el que pierde la carrera (clave única) no falla ni pisa nada.
    await this.pg.tenantTx((tx) =>
      tx
        .insert(roles)
        .values({
          id: nuevoId(),
          businessId: b,
          key: norm(input.key),
          name: input.name,
          description: input.description,
          permissions: input.permissions,
          isSystem: true,
        })
        .onConflictDoNothing({ target: [roles.businessId, roles.key] }),
    );
  }

  async upsertSystemRole(input: NewRole): Promise<void> {
    const b = empresaParaConsulta();
    // Refresca nombre, descripción, permisos e `isSystem`; NO toca `permissionsCustomized`.
    await this.pg.tenantTx((tx) =>
      tx
        .insert(roles)
        .values({
          id: nuevoId(),
          businessId: b,
          key: norm(input.key),
          name: input.name,
          description: input.description,
          permissions: input.permissions,
          isSystem: true,
        })
        .onConflictDoUpdate({
          target: [roles.businessId, roles.key],
          set: {
            name: input.name,
            description: input.description,
            permissions: input.permissions,
            isSystem: true,
          },
        }),
    );
  }
}
