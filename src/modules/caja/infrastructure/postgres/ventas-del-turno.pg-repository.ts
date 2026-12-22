import { Injectable } from '@nestjs/common';
import { and, count, eq } from 'drizzle-orm';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { VentaDelTurno } from '../../domain/caja';
import type { VentasDelTurnoRepository } from '../../domain/repositories/ventas-del-turno.repository';
import { salesOrders } from '../../../sales/infrastructure/postgres/sales.schema';
import { ventasCompletadasDelTurno } from '../../../sales/infrastructure/postgres/venta.pg-repository';

/**
 * Lectura de ventas y cuentas abiertas sobre Postgres, para el arqueo. Las
 * tablas son de `sales`: caja solo las lee (misma forma que devolvía Mongo: la
 * venta entera).
 */
@Injectable()
export class VentasDelTurnoPgRepository implements VentasDelTurnoRepository {
  constructor(private readonly pg: PostgresService) {}

  async completadas(sesionId: string): Promise<VentaDelTurno[]> {
    const empresa = empresaParaConsulta();
    const ventas = await this.pg.tenantTx((tx) => ventasCompletadasDelTurno(tx, empresa, sesionId));
    return ventas as unknown as VentaDelTurno[];
  }

  async contarCuentasAbiertas(sedeId: string): Promise<number> {
    const empresa = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: count() })
        .from(salesOrders)
        .where(and(eq(salesOrders.businessId, empresa), eq(salesOrders.sedeId, sedeId), eq(salesOrders.status, 'open'))),
    );
    return Number(f?.n ?? 0);
  }
}
