import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { DevolucionData } from '../../domain/devolucion';
import type {
  CambiosDevolucion,
  DevolucionRepository,
  NuevaDevolucion,
} from '../../domain/repositories/devolucion.repository';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import { ESTADOS_ABIERTOS } from '../../domain/sale-return';
import { aPlanoPg, cambiosConNulos, indiceDuplicado } from './comun';
import { saleReturns as D } from './sales.schema';

/** `procesandoHasta` es `null` (no ausente) cuando nadie tiene el turno, como el default de Mongo. */
const plano = (fila: typeof D.$inferSelect): DevolucionData => aPlanoPg<DevolucionData>(fila, ['procesandoHasta']);

/** Le falta nota fiscal emitida (`notaFiscal.estado` distinto de `emitida`, incluso sin nota). */
const sinNotaEmitida = sql`${D.notaFiscal}->>'estado' is distinct from 'emitida'`;
/** Entra en la cuenta de «por contar»: ni emitida ni `sin_nota`. */
const porContar = sql`coalesce(${D.notaFiscal}->>'estado', '') not in ('emitida', 'sin_nota')`;
/** Nadie tiene el turno, o el turno ya venció. */
const turnoLibre = (ahora: Date): SQL => or(isNull(D.procesandoHasta), lt(D.procesandoHasta, ahora))!;

/**
 * Devoluciones y rebajas sobre Postgres (`sale_returns`). Las consultas y los
 * candados por condición son los de `SaleReturnsService`; el índice único
 * parcial (empresa, venta, llave) hace idempotente el registro. Líneas y
 * componentes se leen siempre enteros con la devolución: `jsonb`.
 */
@Injectable()
export class DevolucionPgRepository implements DevolucionRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(datos: NuevaDevolucion): Promise<DevolucionData> {
    const empresa = empresaParaConsulta();
    try {
      return await this.pg.tenantTx(async (tx) => {
        const [fila] = await tx
          .insert(D)
          .values({
            id: nuevoId(),
            businessId: empresa,
            saleId: datos.saleId,
            saleNumber: datos.saleNumber.trim(),
            sedeId: datos.sedeId,
            lines: datos.lines,
            components: datos.components ?? [],
            kind: datos.kind ?? null,
            concepto: datos.concepto ?? null,
            reason: datos.reason ?? null,
            restock: datos.restock ?? null,
            wasteRecorded: datos.wasteRecorded ?? false,
            refundMethod: datos.refundMethod,
            refundTotal: datos.refundTotal,
            refundTax: datos.refundTax ?? 0,
            tipRefund: datos.tipRefund ?? 0,
            note: datos.note?.trim() ?? null,
            idempotencyKey: datos.idempotencyKey?.trim() ?? null,
            customerId: datos.customerId ?? null,
            estado: datos.estado ?? null,
            procesandoHasta: datos.procesandoHasta ?? null,
            carteraHecha: datos.carteraHecha ?? null,
            stockHecho: datos.stockHecho ?? null,
            cajaHecha: datos.cajaHecha ?? null,
            asientoHecho: datos.asientoHecho ?? null,
            abonoCartera: datos.abonoCartera ?? 0,
            aSaldoFavor: datos.aSaldoFavor ?? 0,
            notaFiscal: datos.notaFiscal ?? null,
            userId: datos.userId.trim(),
            userEmail: datos.userEmail.trim(),
          })
          .returning();
        return plano(fila!);
      });
    } catch (err) {
      if (indiceDuplicado(err) !== null) throw new ClaveDuplicadaError('llave_de_devolucion');
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<DevolucionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async buscarPorLlave(ventaId: string, llave: string): Promise<DevolucionData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.saleId, ventaId), eq(D.idempotencyKey, llave))),
    );
    return fila ? plano(fila) : null;
  }

  async listarDeVenta(ventaId: string): Promise<DevolucionData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.saleId, ventaId)))
        .orderBy(desc(D.createdAt), desc(D.seq)),
    );
    return filas.map(plano);
  }

  async todasDeVenta(ventaId: string): Promise<DevolucionData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.saleId, ventaId)))
        .orderBy(asc(D.createdAt), asc(D.seq)),
    );
    return filas.map(plano);
  }

  async contarDeVenta(ventaId: string): Promise<number> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: count() })
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.saleId, ventaId))),
    );
    return Number(fila?.n ?? 0);
  }

  /** Un campo con `undefined` se quita (`$unset` en Mongo): queda `null`. */
  async actualizar(id: string, cambios: CambiosDevolucion): Promise<void> {
    const set = cambiosConNulos(cambios);
    if (Object.keys(set).length === 0) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(D)
        .set(set)
        .where(and(eq(D.businessId, empresa), eq(D.id, id))),
    );
  }

  async eliminar(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(D).where(and(eq(D.businessId, empresa), eq(D.id, id))));
  }

  async tomarTurno(id: string, hasta: Date, ahora: Date): Promise<DevolucionData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .update(D)
        .set({ procesandoHasta: hasta })
        .where(
          and(
            eq(D.businessId, empresa),
            eq(D.id, id),
            inArray(D.estado, [...ESTADOS_ABIERTOS]),
            turnoLibre(ahora),
          ),
        )
        .returning(),
    );
    return fila ? plano(fila) : null;
  }

  async soltarTurno(id: string, turno: Date): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(D)
        .set({ procesandoHasta: null })
        .where(and(eq(D.businessId, empresa), eq(D.id, id), eq(D.procesandoHasta, turno))),
    );
  }

  async listarAbiertas(
    sedeIds: readonly string[] | null,
    pagina: number,
    limite: number,
  ): Promise<{ items: DevolucionData[]; total: number }> {
    const empresa = empresaParaConsulta();
    const donde = and(
      eq(D.businessId, empresa),
      inArray(D.estado, [...ESTADOS_ABIERTOS]),
      // Una lista vacía no ve nada (como el `$in: []` de Mongo).
      sedeIds ? (sedeIds.length ? inArray(D.sedeId, [...sedeIds]) : sql`false`) : undefined,
    );
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(D)
        .where(donde)
        .orderBy(asc(D.createdAt), asc(D.seq))
        .limit(limite)
        .offset((pagina - 1) * limite);
      const [total] = await tx.select({ n: count() }).from(D).where(donde);
      return { items: filas.map(plano), total: Number(total?.n ?? 0) };
    });
  }

  async listarVaradas(antesDe: Date, ahora: Date, limite: number): Promise<DevolucionData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.estado, 'en_curso'), lt(D.createdAt, antesDe), turnoLibre(ahora)))
        .orderBy(asc(D.createdAt), asc(D.seq))
        .limit(limite),
    );
    return filas.map(plano);
  }

  async contarSinNotaPorVenta(ventaIds: readonly string[]): Promise<Map<string, number>> {
    const cuenta = new Map<string, number>();
    if (ventaIds.length === 0) return cuenta;
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ saleId: D.saleId, n: count() })
        .from(D)
        .where(and(eq(D.businessId, empresa), inArray(D.saleId, [...ventaIds]), porContar))
        .groupBy(D.saleId),
    );
    for (const f of filas) if (f.saleId) cuenta.set(f.saleId, Number(f.n));
    return cuenta;
  }

  async listarSinNota(ventaId: string): Promise<DevolucionData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(D)
        .where(and(eq(D.businessId, empresa), eq(D.saleId, ventaId), sinNotaEmitida))
        .orderBy(asc(D.createdAt), asc(D.seq)),
    );
    return filas.map(plano);
  }
}
