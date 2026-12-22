import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, lte } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { ConciliacionPagoData, NuevaConciliacionPago } from '../../domain/finanzas';
import type { ConciliacionPagoRepository } from '../../domain/repositories/conciliacion-pago.repository';
import { aPlanoPg, conDuplicado, limpiar } from './comun';
import { paymentSettlements as S } from './finance.schema';

const plano = (fila: typeof S.$inferSelect) => aPlanoPg<ConciliacionPagoData>(fila);

/**
 * Conciliaciones de pagos digitales sobre Postgres (`app.payment_settlements`).
 * El índice único (empresa, sede, día, canal) garantiza una conciliación por
 * sede, día y canal; el 23505 sale como `RegistroDuplicadoError`.
 */
@Injectable()
export class ConciliacionPagoPgRepository implements ConciliacionPagoRepository {
  constructor(private readonly pg: PostgresService) {}

  async listarDelRango(sedeId: string, desde: string, hasta: string): Promise<ConciliacionPagoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(S)
        .where(and(eq(S.businessId, empresa), eq(S.sedeId, sedeId), gte(S.date, desde), lte(S.date, hasta)))
        .orderBy(asc(S.date), asc(S.key), asc(S.id)),
    );
    return filas.map(plano);
  }

  async listarClaves(sedeId: string, desde: string, hasta: string): Promise<{ date: string; key: string }[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx((tx) =>
      tx
        .select({ date: S.date, key: S.key })
        .from(S)
        .where(and(eq(S.businessId, empresa), eq(S.sedeId, sedeId), gte(S.date, desde), lte(S.date, hasta)))
        .orderBy(asc(S.date), asc(S.key)),
    );
  }

  async buscarPorId(id: string): Promise<ConciliacionPagoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(S).where(and(eq(S.businessId, empresa), eq(S.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async crear(nueva: NuevaConciliacionPago): Promise<ConciliacionPagoData> {
    const empresa = empresaParaConsulta();
    const [fila] = await conDuplicado(() =>
      this.pg.tenantTx((tx) =>
        tx
          .insert(S)
          .values({
            ...limpiar(nueva, ['key', 'franchise', 'createdByEmail']),
            id: nuevoId(),
            businessId: empresa,
          } as typeof S.$inferInsert)
          .returning(),
      ),
    );
    return plano(fila!);
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(S).where(and(eq(S.businessId, empresa), eq(S.id, id))));
  }
}
