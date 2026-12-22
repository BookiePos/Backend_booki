import { Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { ReservaOfflineData } from '../../domain/offline-registros';
import type {
  NuevaReservaOffline,
  ReservaOfflineRepository,
} from '../../domain/repositories/reserva-offline.repository';
import { aPlanoPg } from './comun';
import { offlineReservations as R } from './sales.schema';

const plano = (fila: typeof R.$inferSelect): ReservaOfflineData => aPlanoPg<ReservaOfflineData>(fila);

/** Reservas de consecutivos offline sobre Postgres. */
@Injectable()
export class ReservaOfflinePgRepository implements ReservaOfflineRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(datos: NuevaReservaOffline): Promise<ReservaOfflineData> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .insert(R)
        .values({
          id: nuevoId(),
          businessId: empresa,
          sedeId: datos.sedeId,
          cajaSessionId: datos.cajaSessionId,
          userId: datos.userId,
          userEmail: datos.userEmail,
          deviceId: datos.deviceId.trim(),
          prefix: datos.prefix.trim(),
          from: datos.from,
          to: datos.to,
        })
        .returning();
      return plano(fila!);
    });
  }

  async buscar(id: string, sedeId: string): Promise<ReservaOfflineData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(R)
        .where(and(eq(R.businessId, empresa), eq(R.id, id), eq(R.sedeId, sedeId))),
    );
    return fila ? plano(fila) : null;
  }

  async listarDeSede(sedeId: string, limite: number): Promise<ReservaOfflineData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(R)
        .where(and(eq(R.businessId, empresa), eq(R.sedeId, sedeId)))
        .orderBy(desc(R.createdAt), desc(R.seq))
        .limit(limite),
    );
    return filas.map(plano);
  }
}
