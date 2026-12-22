import { Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { MovimientoCaja, NuevoMovimientoCaja } from '../../domain/caja';
import type { MovimientoCajaRepository } from '../../domain/repositories/movimiento-caja.repository';
import { cajaMovements as M } from './caja.schema';

function aMovimiento(f: typeof M.$inferSelect): MovimientoCaja {
  const { businessId: _b, ...resto } = f;
  const plano: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(resto)) if (v !== null && v !== undefined) plano[k] = v;
  return { ...plano, id: f.id, _id: f.id } as unknown as MovimientoCaja;
}

const recortar = (v: string | undefined): string | undefined => (v === undefined ? v : v.trim());

/** Movimientos manuales de caja sobre Postgres (`app.caja_movements`). */
@Injectable()
export class MovimientoCajaPgRepository implements MovimientoCajaRepository {
  constructor(private readonly pg: PostgresService) {}

  async registrar(movimiento: NuevoMovimientoCaja): Promise<MovimientoCaja> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(M)
        .values({
          id: nuevoId(),
          businessId: empresa,
          sessionId: movimiento.sessionId,
          sedeId: movimiento.sedeId,
          type: movimiento.type,
          amount: movimiento.amount,
          reason: recortar(movimiento.reason),
          note: recortar(movimiento.note),
          userId: movimiento.userId,
          userEmail: movimiento.userEmail,
          userName: movimiento.userName,
        })
        .returning(),
    );
    return aMovimiento(fila!);
  }

  async listarDeSesion(sesionId: string): Promise<MovimientoCaja[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(M)
        .where(and(eq(M.businessId, empresa), eq(M.sessionId, sesionId)))
        .orderBy(desc(M.createdAt), desc(M.id)),
    );
    return filas.map(aMovimiento);
  }
}
