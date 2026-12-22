import { Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { CuentaData, LineaCuentaData } from '../../domain/cuenta';
import type { OrderStatus } from '../../domain/order.constants';
import type {
  CambiosCuenta,
  CuentaRepository,
  NuevaCuenta,
} from '../../domain/repositories/cuenta.repository';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import { aPlanoPg, indiceDuplicado } from './comun';
import { salesOrders as O } from './sales.schema';

const plano = (fila: typeof O.$inferSelect): CuentaData => aPlanoPg<CuentaData>(fila);

/** `paidQty` por defecto 0, como el esquema de Mongoose. */
const conPagado = (lineas: readonly LineaCuentaData[]): LineaCuentaData[] =>
  lineas.map((l) => ({ ...l, paidQty: l.paidQty ?? 0 }));

/** Las líneas con lo pagado nuevo en cada posición (solo en las que ya existen). */
const conPagadoEn = (lineas: readonly LineaCuentaData[], pagado: readonly number[]): LineaCuentaData[] =>
  lineas.map((l, i) => (i < pagado.length ? { ...l, paidQty: pagado[i]! } : l));

/**
 * Cuentas abiertas sobre Postgres (`sales_orders`). Las líneas van en un
 * `jsonb` (siempre se leen enteras con la cuenta). El cobro se toma con el
 * candado de la fila (`for update`) y la condición (abierta + secuencia leída)
 * en la misma transacción: quien llega segundo ve la secuencia ya movida.
 */
@Injectable()
export class CuentaPgRepository implements CuentaRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(datos: NuevaCuenta): Promise<CuentaData> {
    const empresa = empresaParaConsulta();
    try {
      return await this.pg.tenantTx(async (tx) => {
        const [fila] = await tx
          .insert(O)
          .values({
            id: nuevoId(),
            businessId: empresa,
            orderNumber: datos.orderNumber.trim(),
            sedeId: datos.sedeId,
            status: datos.status,
            label: datos.label?.trim() ?? null,
            note: datos.note?.trim() ?? null,
            lines: conPagado(datos.lines ?? []),
            openedById: datos.openedById,
            openedByEmail: datos.openedByEmail,
            restaurantOrderId: datos.restaurantOrderId ?? null,
          })
          .returning();
        return plano(fila!);
      });
    } catch (err) {
      if (indiceDuplicado(err) !== null) throw new ClaveDuplicadaError('numero_de_cuenta');
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<CuentaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(O)
        .where(and(eq(O.businessId, empresa), eq(O.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async listarPorSede(sedeId: string, status: OrderStatus): Promise<CuentaData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(O)
        .where(and(eq(O.businessId, empresa), eq(O.sedeId, sedeId), eq(O.status, status)))
        .orderBy(desc(O.updatedAt), desc(O.seq)),
    );
    return filas.map(plano);
  }

  /** Un campo con `undefined` se quita (queda `null`), igual que `doc.set(campo, undefined)`. */
  async actualizar(id: string, cambios: CambiosCuenta): Promise<CuentaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const set: Record<string, unknown> = {};
    for (const [campo, valor] of Object.entries(cambios)) {
      set[campo] = campo === 'lines' ? conPagado((valor as LineaCuentaData[] | undefined) ?? []) : (valor ?? null);
    }
    return this.pg.tenantTx(async (tx) => {
      const [fila] = Object.keys(set).length
        ? await tx
            .update(O)
            .set(set)
            .where(and(eq(O.businessId, empresa), eq(O.id, id)))
            .returning()
        : await tx
            .select()
            .from(O)
            .where(and(eq(O.businessId, empresa), eq(O.id, id)));
      return fila ? plano(fila) : null;
    });
  }

  async tomarCobro(
    id: string,
    secuenciaLeida: number,
    pagadoDespues: readonly number[],
    cierreEn?: Date,
  ): Promise<CuentaData | null> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      // Candado de fila: la condición se evalúa con el valor vigente.
      const [actual] = await tx
        .select()
        .from(O)
        .where(
          and(eq(O.businessId, empresa), eq(O.id, id), eq(O.status, 'open'), eq(O.paymentSeq, secuenciaLeida)),
        )
        .for('update');
      if (!actual) return null;
      const [fila] = await tx
        .update(O)
        .set({
          lines: conPagadoEn(actual.lines, pagadoDespues),
          paymentSeq: secuenciaLeida + 1,
          ...(cierreEn ? { status: 'closed', closedAt: cierreEn } : {}),
        })
        .where(and(eq(O.businessId, empresa), eq(O.id, id)))
        .returning();
      return plano(fila!);
    });
  }

  async devolverCobro(id: string, pagadoAntes: readonly number[]): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx(async (tx) => {
      const [actual] = await tx
        .select()
        .from(O)
        .where(and(eq(O.businessId, empresa), eq(O.id, id)))
        .for('update');
      if (!actual) return;
      await tx
        .update(O)
        .set({ lines: conPagadoEn(actual.lines, pagadoAntes), status: 'open', closedAt: null })
        .where(and(eq(O.businessId, empresa), eq(O.id, id)));
    });
  }

  async enlazarVenta(id: string, ventaId: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(O)
        .set({ saleId: ventaId, saleIds: sql`array_append(${O.saleIds}, ${ventaId}::text)` })
        .where(and(eq(O.businessId, empresa), eq(O.id, id))),
    );
  }
}
