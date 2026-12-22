import { Injectable } from '@nestjs/common';
import { and, eq, lt, sql } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { ContadorRepository } from '../../domain/repositories/contador.repository';
import { salesCounters as C } from './sales.schema';

/**
 * Contadores atómicos sobre Postgres (`sales_counters`): `insert … on conflict
 * do update set seq = seq + n returning`, una fila por empresa y clave. Cada
 * llamada corre en SU transacción (como el `$inc` de Mongo): el número gastado
 * no se devuelve si quien lo pidió falla después.
 */
@Injectable()
export class ContadorPgRepository implements ContadorRepository {
  constructor(private readonly pg: PostgresService) {}

  async siguiente(clave: string, incremento = 1): Promise<number> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .insert(C)
        .values({ id: nuevoId(), businessId: empresa, clave, seq: incremento })
        .onConflictDoUpdate({
          target: [C.businessId, C.clave],
          set: { seq: sql`${C.seq} + ${incremento}` },
        })
        .returning({ seq: C.seq });
      return fila!.seq;
    });
  }

  async crearSiNoExiste(clave: string, valor: number): Promise<boolean> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .insert(C)
        .values({ id: nuevoId(), businessId: empresa, clave, seq: valor })
        .onConflictDoNothing({ target: [C.businessId, C.clave] })
        .returning({ id: C.id });
      return filas.length > 0;
    });
  }

  async retomarSiMenorQue(clave: string, limite: number, valor: number): Promise<boolean> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .update(C)
        .set({ seq: valor })
        .where(and(eq(C.businessId, empresa), eq(C.clave, clave), lt(C.seq, limite)))
        .returning({ id: C.id });
      return filas.length > 0;
    });
  }

  async eliminar(clave: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(C).where(and(eq(C.businessId, empresa), eq(C.clave, clave))));
  }
}
