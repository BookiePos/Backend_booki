import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, isNotNull, lte, ne, sql } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { FiltroAuditoria, NuevoRegistroAuditoria, RegistroAuditoria } from '../../domain/audit-log';
import type { RegistroAuditoriaRepository } from '../../domain/repositories/registro-auditoria.repository';
import { coreAuditLogs } from './core-audit.schema';

type Fila = typeof coreAuditLogs.$inferSelect;

function aRegistro(f: Fila): RegistroAuditoria {
  const { businessId: _b, ...resto } = f;
  const plano: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(resto)) if (v !== null && v !== undefined) plano[k] = v;
  plano._id = f.id;
  return plano as unknown as RegistroAuditoria;
}

/**
 * Auditoría sobre Postgres (`app.core_audit_logs`). De solo agregar: aquí
 * tampoco hay editar ni borrar, y la tabla no tiene política de `update` ni de
 * `delete` (ver `core-audit.schema.ts`).
 */
@Injectable()
export class RegistroAuditoriaPgRepository implements RegistroAuditoriaRepository {
  constructor(private readonly pg: PostgresService) {}

  async registrar(registro: NuevoRegistroAuditoria): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx.insert(coreAuditLogs).values({
        ...registro,
        id: nuevoId(),
        businessId: empresa,
        userEmail: registro.userEmail?.trim(),
        userName: registro.userName?.trim(),
        role: registro.role?.trim(),
        error: registro.error?.trim(),
        action: registro.action?.trim(),
      }),
    );
  }

  async listar(filtro: FiltroAuditoria): Promise<RegistroAuditoria[]> {
    const empresa = empresaParaConsulta();
    const condiciones = [
      eq(coreAuditLogs.businessId, empresa),
      filtro.userEmail ? eq(coreAuditLogs.userEmail, filtro.userEmail) : undefined,
      filtro.module ? eq(coreAuditLogs.module, filtro.module) : undefined,
      filtro.method ? eq(coreAuditLogs.method, filtro.method) : undefined,
      filtro.desde ? gte(coreAuditLogs.at, filtro.desde) : undefined,
      filtro.hasta ? lte(coreAuditLogs.at, filtro.hasta) : undefined,
    ];
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(coreAuditLogs)
        .where(and(...condiciones))
        // Lo más reciente primero; el id desempata (los ids nuevos ordenan por fecha).
        .orderBy(desc(coreAuditLogs.at), desc(coreAuditLogs.id))
        .limit(filtro.limit),
    );
    return filas.map(aRegistro);
  }

  async modulos(): Promise<string[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ module: coreAuditLogs.module })
        .from(coreAuditLogs)
        .where(and(eq(coreAuditLogs.businessId, empresa), isNotNull(coreAuditLogs.module), ne(coreAuditLogs.module, '')))
        .groupBy(coreAuditLogs.module)
        .orderBy(sql`${coreAuditLogs.module} collate "C"`),
    );
    return filas.map((f) => f.module as string);
  }
}
