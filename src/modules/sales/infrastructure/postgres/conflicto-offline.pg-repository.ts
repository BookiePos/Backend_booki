import { Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { ConflictoOfflineData } from '../../domain/offline-registros';
import type {
  ConflictoOfflineRepository,
  DatosConflictoOffline,
} from '../../domain/repositories/conflicto-offline.repository';
import { aPlanoPg } from './comun';
import { offlineConflicts as C } from './sales.schema';

const plano = (fila: typeof C.$inferSelect): ConflictoOfflineData => aPlanoPg<ConflictoOfflineData>(fila);

/** Bandeja de conflictos offline sobre Postgres. */
@Injectable()
export class ConflictoOfflinePgRepository implements ConflictoOfflineRepository {
  constructor(private readonly pg: PostgresService) {}

  async buscarPorId(id: string): Promise<ConflictoOfflineData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(C)
        .where(and(eq(C.businessId, empresa), eq(C.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async buscarAbierto(id: string): Promise<ConflictoOfflineData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(C)
        .where(and(eq(C.businessId, empresa), eq(C.id, id), eq(C.status, 'abierto'))),
    );
    return fila ? plano(fila) : null;
  }

  async listarAbiertos(sedeId: string, limite: number): Promise<ConflictoOfflineData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(C)
        .where(and(eq(C.businessId, empresa), eq(C.sedeId, sedeId), eq(C.status, 'abierto')))
        .orderBy(desc(C.updatedAt), desc(C.seq))
        .limit(limite),
    );
    return filas.map(plano);
  }

  /** Upsert por (empresa, id): vuelve a dejar el conflicto abierto con los datos nuevos. */
  async guardarAbierto(id: string, datos: DatosConflictoOffline): Promise<void> {
    const empresa = empresaParaConsulta();
    const valores = {
      sedeId: datos.sedeId,
      saleNumber: datos.saleNumber,
      reason: datos.reason,
      message: datos.message,
      userId: datos.userId,
      userEmail: datos.userEmail ?? null,
      soldAt: datos.soldAt ?? null,
      expectedGrandTotal: datos.expectedGrandTotal ?? null,
      payload: datos.payload,
      status: 'abierto',
    };
    await this.pg.tenantTx((tx) =>
      tx
        .insert(C)
        .values({ id, businessId: empresa, ...valores })
        .onConflictDoUpdate({ target: [C.businessId, C.id], set: { ...valores, updatedAt: new Date() } }),
    );
  }

  async resolver(id: string, ventaId: string, userId: string, en: Date): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(C)
        .set({ status: 'resuelto', saleId: ventaId, resolvedById: userId, resolvedAt: en })
        .where(and(eq(C.businessId, empresa), eq(C.id, id))),
    );
  }
}
