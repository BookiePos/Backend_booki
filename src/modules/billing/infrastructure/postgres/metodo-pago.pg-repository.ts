import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import type { MetodoPagoRepository } from '../../domain/repositories/metodo-pago.repository';
import type { MetodoPagoData, NuevoMetodoPago } from '../../domain/suscripcion';
import { metodosPago as t } from './billing.schema';
import { aPlanoControl } from './comun';

/** Tarjetas guardadas sobre Postgres (`billing_payment_methods`, plano de control). */
@Injectable()
export class MetodoPagoPgRepository implements MetodoPagoRepository {
  constructor(private readonly pg: PostgresService) {}

  async buscarPorEmpresa(businessId: string): Promise<MetodoPagoData | null> {
    const [f] = await this.pg.control((tx) => tx.select().from(t).where(eq(t.businessId, businessId)).limit(1));
    return f ? aPlanoControl<MetodoPagoData>(f, ['brand', 'lastFour']) : null;
  }

  async guardar(businessId: string, metodo: NuevoMetodoPago): Promise<void> {
    await this.pg.control((tx) =>
      tx
        .insert(t)
        .values({ id: nuevoId(), businessId, ...metodo })
        .onConflictDoUpdate({
          target: t.businessId,
          set: { ...metodo, updatedAt: new Date() },
        }),
    );
  }
}
