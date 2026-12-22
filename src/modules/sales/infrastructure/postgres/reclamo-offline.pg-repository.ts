import { Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { ReclamoOfflineData } from '../../domain/offline-registros';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import type {
  NuevoReclamoOffline,
  ReclamoOfflineRepository,
} from '../../domain/repositories/reclamo-offline.repository';
import { aPlanoPg, indiceDuplicado } from './comun';
import { offlineSaleClaims as R } from './sales.schema';

const IDX_NUMERO = 'offline_sale_claims_sede_numero_uq';

const plano = (fila: typeof R.$inferSelect): ReclamoOfflineData => aPlanoPg<ReclamoOfflineData>(fila);

/**
 * Candados de las ventas offline sobre Postgres. El índice único
 * (empresa, sede, número) y la llave primaria (el UUID) impiden vender dos
 * veces el mismo consecutivo o el mismo cobro; el 23505 se traduce como el
 * E11000 de Mongo.
 */
@Injectable()
export class ReclamoOfflinePgRepository implements ReclamoOfflineRepository {
  constructor(private readonly pg: PostgresService) {}

  async tomar(datos: NuevoReclamoOffline): Promise<void> {
    const empresa = empresaParaConsulta();
    try {
      await this.pg.tenantTx((tx) =>
        tx.insert(R).values({
          id: datos.id,
          businessId: empresa,
          sedeId: datos.sedeId,
          saleNumber: datos.saleNumber,
          reservationId: datos.reservationId,
          userId: datos.userId,
          status: 'processing',
        }),
      );
    } catch (err) {
      const indice = indiceDuplicado(err);
      if (indice === null) throw err;
      // Choque por el consecutivo (otra venta lo usó) o por el UUID (otra petición en curso).
      throw new ClaveDuplicadaError(indice === IDX_NUMERO ? 'candado_offline_numero' : 'candado_offline_uuid');
    }
  }

  async buscarPorId(id: string): Promise<ReclamoOfflineData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(R)
        .where(and(eq(R.businessId, empresa), eq(R.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async listarHechosDeReservas(reservaIds: readonly string[]): Promise<ReclamoOfflineData[]> {
    if (reservaIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(R)
        .where(and(eq(R.businessId, empresa), inArray(R.reservationId, [...reservaIds]), eq(R.status, 'done'))),
    );
    return filas.map(plano);
  }

  async marcarHecho(id: string, ventaId: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(R)
        .set({ status: 'done', saleId: ventaId })
        .where(and(eq(R.businessId, empresa), eq(R.id, id))),
    );
  }

  async soltarEnProceso(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx.delete(R).where(and(eq(R.businessId, empresa), eq(R.id, id), eq(R.status, 'processing'))),
    );
  }

  async eliminar(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(R).where(and(eq(R.businessId, empresa), eq(R.id, id))));
  }
}
