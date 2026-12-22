import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lte, notInArray, or, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  MovimientoParaSaldo,
  MovimientoTesoreriaData,
  NuevoMovimientoTesoreria,
} from '../../domain/finanzas';
import type { MovementSource } from '../../domain/finance.constants';
import type { MovimientoTesoreriaRepository } from '../../domain/repositories/movimiento-tesoreria.repository';
import { aPlanoPg, conDuplicado, limpiar } from './comun';
import { financeMovements as M } from './finance.schema';

const NULOS = ['sedeId', 'sourceId'];
const plano = (fila: typeof M.$inferSelect) => aPlanoPg<MovimientoTesoreriaData>(fila, NULOS);

/**
 * Movimientos de tesorería sobre Postgres (`app.finance_movements`). El índice
 * único parcial (empresa, origen, id de origen) con `auto = true` hace
 * idempotente el auto-posteo; el 23505 sale como `RegistroDuplicadoError`.
 */
@Injectable()
export class MovimientoTesoreriaPgRepository implements MovimientoTesoreriaRepository {
  constructor(private readonly pg: PostgresService) {}

  async listarDeCuenta(
    cuentaId: string,
    rango: { desde?: string; hasta?: string },
  ): Promise<MovimientoTesoreriaData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(M)
        .where(
          and(
            eq(M.businessId, empresa),
            eq(M.accountId, cuentaId),
            rango.desde ? gte(M.date, rango.desde) : undefined,
            rango.hasta ? lte(M.date, rango.hasta) : undefined,
          ),
        )
        // Más reciente primero; `seq` desempata lo creado en el mismo instante.
        .orderBy(desc(M.date), desc(M.createdAt), desc(M.seq)),
    );
    return filas.map(plano);
  }

  async resumenDeCuenta(cuentaId: string): Promise<MovimientoParaSaldo[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx((tx) =>
      tx
        .select({ direction: M.direction, amount: M.amount, reconciled: M.reconciled })
        .from(M)
        .where(and(eq(M.businessId, empresa), eq(M.accountId, cuentaId)))
        .orderBy(M.seq),
    );
  }

  async crear(nuevo: NuevoMovimientoTesoreria): Promise<MovimientoTesoreriaData> {
    const empresa = empresaParaConsulta();
    const [fila] = await conDuplicado(() =>
      this.pg.tenantTx((tx) =>
        tx
          .insert(M)
          .values({
            ...limpiar(nuevo, ['sourceId', 'createdByEmail']),
            sedeId: nuevo.sedeId ? nuevo.sedeId : null,
            id: nuevoId(),
            businessId: empresa,
          } as typeof M.$inferInsert)
          .returning(),
      ),
    );
    return plano(fila!);
  }

  async fijarConciliados(cuentaId: string, ids: readonly string[]): Promise<void> {
    const empresa = empresaParaConsulta();
    const validos = ids.filter(esIdValido);
    const deLaCuenta = and(eq(M.businessId, empresa), eq(M.accountId, cuentaId));
    // Las dos pasadas en una sola transacción: el set queda fijado entero o no cambia.
    await this.pg.tenantTx(async (tx) => {
      if (validos.length > 0) {
        await tx.update(M).set({ reconciled: true }).where(and(deLaCuenta, inArray(M.id, validos)));
      }
      await tx
        .update(M)
        .set({ reconciled: false })
        .where(and(deLaCuenta, validos.length > 0 ? notInArray(M.id, validos) : undefined));
    });
  }

  async eliminarAutomaticos(
    tipoOrigen: MovementSource,
    origenIds: readonly string[],
    opciones: { conDerivados: boolean },
  ): Promise<void> {
    const ids = [...origenIds];
    if (ids.length === 0) return;
    const empresa = empresaParaConsulta();
    // Una venta con canales (ítem 6.4) deja movimientos `<ventaId>:<canal>...`.
    const origen = opciones.conDerivados
      ? or(inArray(M.sourceId, ids), ...ids.map((id) => sql`starts_with(${M.sourceId}, ${id + ':'})`))
      : inArray(M.sourceId, ids);
    await this.pg.tenantTx((tx) =>
      tx.delete(M).where(and(eq(M.businessId, empresa), eq(M.sourceType, tipoOrigen), origen, eq(M.auto, true))),
    );
  }
}
