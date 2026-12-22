import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { FolioRepository } from '../../domain/repositories/folio.repository';
import { salesCounters as C } from '../../../sales/infrastructure/postgres/sales.schema';

/**
 * Consecutivos de la facturación y la nómina electrónica sobre Postgres. Usa
 * `sales_counters` (bigint), la misma tabla de ventas, como en Mongo ambos usan la
 * colección `counters`: las claves (`fe:…`, `nc:…`, `nomina:…`) no chocan con las
 * de ventas y la copia de la fase 4 es una sola.
 *
 * Cada operación es UNA sentencia atómica en SU transacción (como el `$inc` de
 * Mongo): un número entregado no se devuelve si quien lo pidió falla después.
 */
@Injectable()
export class FolioPgRepository implements FolioRepository {
  constructor(private readonly pg: PostgresService) {}

  private deClave(empresa: string, clave: string) {
    return and(eq(C.businessId, empresa), eq(C.clave, clave));
  }

  async siguiente(clave: string): Promise<number> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      // Lo normal: la fila ya existe (bloqueo de fila, sin tocar el índice).
      const [fila] = await tx
        .update(C)
        .set({ seq: sql`${C.seq} + 1` })
        .where(this.deClave(empresa, clave))
        .returning({ seq: C.seq });
      if (fila) return fila.seq;
      // Primera vez: se estrena; si otro la creó a la vez, suma sobre la suya.
      const [nueva] = await tx
        .insert(C)
        .values({ id: nuevoId(), businessId: empresa, clave, seq: 1 })
        .onConflictDoUpdate({ target: [C.businessId, C.clave], set: { seq: sql`${C.seq} + 1` } })
        .returning({ seq: C.seq });
      return nueva!.seq;
    });
  }

  async devolver(clave: string, seq: number): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(C)
        .set({ seq: sql`${C.seq} - 1` })
        .where(and(this.deClave(empresa, clave), eq(C.seq, seq))),
    );
  }

  async subirA(clave: string, seq: number): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .insert(C)
        .values({ id: nuevoId(), businessId: empresa, clave, seq })
        .onConflictDoUpdate({ target: [C.businessId, C.clave], set: { seq: sql`greatest(${C.seq}, excluded.seq)` } }),
    );
  }

  async fijar(clave: string, seq: number): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .insert(C)
        .values({ id: nuevoId(), businessId: empresa, clave, seq })
        .onConflictDoUpdate({ target: [C.businessId, C.clave], set: { seq: sql`excluded.seq` } }),
    );
  }

  async leer(clave: string): Promise<number> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select({ seq: C.seq }).from(C).where(this.deClave(empresa, clave)),
    );
    return fila?.seq ?? 0;
  }
}
