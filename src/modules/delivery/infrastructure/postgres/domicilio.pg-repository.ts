import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, lte, ne, sql, type SQL } from 'drizzle-orm';
import { esIdValido } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { VentaData } from '../../../sales/domain/venta';
import { armar } from '../../../sales/infrastructure/postgres/venta.pg-repository';
import { sales as S } from '../../../sales/infrastructure/postgres/sales.schema';
import type { DeliveryStatus } from '../../domain/delivery.constants';
import type { CambiosEntrega, DomicilioRepository } from '../../domain/repositories/domicilio.repository';

/**
 * Seguimiento de domicilios sobre las ventas de Postgres (`app.sales`): lee las
 * ventas con su armado completo (el de `VentaPgRepository`) y marca el estado
 * de la entrega SOLO en el bloque `delivery` (jsonb) de la venta.
 */
@Injectable()
export class DomicilioPgRepository implements DomicilioRepository {
  constructor(private readonly pg: PostgresService) {}

  async listarDelRango(
    filtro: { sedeId: string; desde: Date; hasta: Date; estado?: DeliveryStatus },
    limite: number,
  ): Promise<VentaData[]> {
    const empresa = empresaParaConsulta();
    const condiciones: (SQL | undefined)[] = [
      eq(S.businessId, empresa),
      eq(S.sedeId, filtro.sedeId),
      eq(S.orderType, 'domicilio'),
      ne(S.status, 'void'),
      gte(S.createdAt, filtro.desde),
      lte(S.createdAt, filtro.hasta),
      filtro.estado ? sql`${S.delivery} ->> 'status' = ${filtro.estado}` : undefined,
    ];
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(S)
        .where(and(...condiciones))
        .orderBy(asc(S.createdAt), asc(S.seq))
        .limit(limite);
      return armar(tx, filas, empresa);
    });
  }

  async buscarVenta(id: string): Promise<VentaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx.select().from(S).where(and(eq(S.businessId, empresa), eq(S.id, id)));
      return (await armar(tx, filas, empresa))[0] ?? null;
    });
  }

  async actualizarEntrega(id: string, cambios: CambiosEntrega): Promise<VentaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    // `undefined` = no tocar; `null` = quitar la clave del bloque. Todo en UN
    // `update` sobre el jsonb (`||` mezcla, `-` quita): lo demás del bloque
    // (zona, tarifa, dirección) queda como estaba y dos cambios a la vez no se
    // pisan entre sí. Sin bloque `delivery` no hay nada que actualizar.
    const poner: Record<string, unknown> = {};
    const quitar: string[] = [];
    for (const [campo, valor] of Object.entries(cambios)) {
      if (valor === undefined) continue;
      if (valor === null) quitar.push(campo);
      else poner[campo] = valor;
    }
    let bloque: SQL = sql`${S.delivery} || ${JSON.stringify(poner)}::jsonb`;
    for (const campo of quitar) bloque = sql`(${bloque}) - ${campo}::text`;
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .update(S)
        .set({ delivery: bloque })
        .where(
          and(
            eq(S.businessId, empresa),
            eq(S.id, id),
            sql`jsonb_typeof(${S.delivery}) = 'object'`,
          ),
        )
        .returning();
      return (await armar(tx, filas, empresa))[0] ?? null;
    });
  }
}
