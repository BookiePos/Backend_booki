import { Injectable } from '@nestjs/common';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { PendienteConciliacion } from '../../domain/asiento';
import type { FalloDelLibro, OperacionConciliacion } from '../../domain/conciliacion';
import type { PendienteConciliacionRepository } from '../../domain/repositories/pendiente-conciliacion.repository';
import { ledgerConciliacionPendientes as P } from './core-ledger.schema';

function aPendiente(f: typeof P.$inferSelect): PendienteConciliacion {
  const { businessId: _b, ...resto } = f;
  return { ...resto, id: f.id, _id: f.id } as unknown as PendienteConciliacion;
}

/** Pendientes de conciliación sobre Postgres (`app.ledger_conciliacion_pendientes`). */
@Injectable()
export class PendienteConciliacionPgRepository implements PendienteConciliacionRepository {
  constructor(private readonly pg: PostgresService) {}

  /**
   * Upsert atómico sobre el índice parcial de abiertos: el fallo repetido suma
   * un intento en la misma fila (`intentos = intentos + 1`).
   */
  async anotarFallo(fallo: FalloDelLibro, cuando: Date): Promise<void> {
    const empresa = empresaParaConsulta();
    const error = fallo.error.slice(0, 500);
    await this.pg.tenantTx((tx) =>
      tx
        .insert(P)
        .values({
          id: nuevoId(),
          businessId: empresa,
          sourceType: fallo.sourceType.trim(),
          sourceId: fallo.sourceId.trim(),
          operacion: fallo.operacion,
          error,
          intentos: 1,
          ultimoFallo: cuando,
          resuelto: false,
        })
        .onConflictDoUpdate({
          target: [P.businessId, P.sourceType, P.sourceId, P.operacion],
          targetWhere: sql`${P.resuelto} = false`,
          set: { error, ultimoFallo: cuando, intentos: sql`${P.intentos} + 1` },
        }),
    );
  }

  async contarAbiertos(): Promise<number> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: count() })
        .from(P)
        .where(and(eq(P.businessId, empresa), eq(P.resuelto, false))),
    );
    return fila?.n ?? 0;
  }

  async listarAbiertos(limit: number): Promise<PendienteConciliacion[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(P)
        .where(and(eq(P.businessId, empresa), eq(P.resuelto, false)))
        .orderBy(desc(P.ultimoFallo), desc(P.id))
        .limit(limit),
    );
    return filas.map(aPendiente);
  }

  async paginaDeAbiertos(despuesDeId: string | null, tamano: number): Promise<PendienteConciliacion[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(P)
        .where(
          and(
            eq(P.businessId, empresa),
            eq(P.resuelto, false),
            despuesDeId ? sql`${P.id} collate "C" > ${despuesDeId}` : undefined,
          ),
        )
        .orderBy(sql`${P.id} collate "C"`)
        .limit(tamano),
    );
    return filas.map(aPendiente);
  }

  async resolver(
    sourceType: string,
    sourceId: string,
    operacion: OperacionConciliacion,
    cuando: Date,
  ): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(P)
        .set({ resuelto: true, resueltoEn: cuando })
        .where(
          and(
            eq(P.businessId, empresa),
            eq(P.sourceType, sourceType),
            eq(P.sourceId, sourceId),
            eq(P.operacion, operacion),
            eq(P.resuelto, false),
          ),
        ),
    );
  }
}
