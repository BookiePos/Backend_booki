import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  SaldoFavorClienteData,
  SaldoFavorMovimientoData,
  TipoMovimientoSaldoFavor,
} from '../../domain/saldo-favor-registros';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import type {
  NuevoMovimientoSaldoFavor,
  SaldoFavorClienteRepository,
  SaldoFavorMovimientoRepository,
} from '../../domain/repositories/saldo-favor.repository';
import { aPlanoPg, listaSql } from './comun';
import { saldoFavorClientes as C, saldoFavorMovimientos as M } from './sales.schema';

const planoCliente = (fila: typeof C.$inferSelect): SaldoFavorClienteData => aPlanoPg<SaldoFavorClienteData>(fila);
/** `customerId` es `null` (no ausente) en un movimiento sin cliente, como el default de Mongo. */
const planoMovimiento = (fila: typeof M.$inferSelect): SaldoFavorMovimientoData =>
  aPlanoPg<SaldoFavorMovimientoData>(fila, ['customerId']);

/** Las marcas de la fila (vacías si aún no tiene). */
const marcas = sql`coalesce(${C.aplicados}, '{}'::text[])`;
/** El movimiento NO está marcado en la fila (`aplicados: { $ne: id }`). */
const sinMarca = (movimientoId: string) => sql`${movimientoId}::text <> all(${marcas})`;

/**
 * Saldo a favor por cliente sobre Postgres. El saldo y su marca de idempotencia
 * (`aplicados`) cambian en la MISMA sentencia: `saldo = saldo ± x` y
 * `array_append(aplicados, id)` con la condición en el `where`, igual que el
 * `$inc` + `$addToSet` de Mongo. `descontar` conserva `saldo >= monto`.
 */
@Injectable()
export class SaldoFavorClientePgRepository implements SaldoFavorClienteRepository {
  constructor(private readonly pg: PostgresService) {}

  async buscarPorCliente(customerId: string): Promise<SaldoFavorClienteData | null> {
    if (!esIdValido(customerId)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(C)
        .where(and(eq(C.businessId, empresa), eq(C.customerId, customerId))),
    );
    return fila ? planoCliente(fila) : null;
  }

  async listar(): Promise<SaldoFavorClienteData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx.select().from(C).where(eq(C.businessId, empresa)).orderBy(desc(C.saldo), asc(C.seq)),
    );
    return filas.map(planoCliente);
  }

  async descontar(customerId: string, movimientoId: string, monto: number): Promise<boolean> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .update(C)
        .set({
          saldo: sql`${C.saldo} - ${monto}`,
          aplicados: sql`array_append(${marcas}, ${movimientoId}::text)`,
        })
        .where(
          and(
            eq(C.businessId, empresa),
            eq(C.customerId, customerId),
            sinMarca(movimientoId),
            gte(C.saldo, monto),
          ),
        )
        .returning({ id: C.id }),
    );
    return filas.length > 0;
  }

  async sumar(customerId: string, movimientoId: string, monto: number, nombre?: string): Promise<void> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .insert(C)
        .values({
          id: nuevoId(),
          businessId: empresa,
          customerId,
          saldo: monto,
          customerName: nombre?.trim() ?? null,
          aplicados: [movimientoId],
        })
        .onConflictDoUpdate({
          target: [C.businessId, C.customerId],
          set: {
            saldo: sql`${C.saldo} + ${monto}`,
            aplicados: sql`array_append(${marcas}, ${movimientoId}::text)`,
            ...(nombre ? { customerName: nombre.trim() } : {}),
          },
          // La fila existe y ya tiene la marca: no se aplica dos veces.
          setWhere: sinMarca(movimientoId),
        })
        .returning({ id: C.id }),
    );
    if (filas.length === 0) throw new ClaveDuplicadaError('saldo_del_cliente');
  }

  async estaMarcado(customerId: string, movimientoId: string): Promise<boolean> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: C.id })
        .from(C)
        .where(
          and(
            eq(C.businessId, empresa),
            eq(C.customerId, customerId),
            sql`${movimientoId}::text = any(${marcas})`,
          ),
        ),
    );
    return filas.length > 0;
  }

  async deshacer(customerId: string, movimientoId: string, delta: number): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(C)
        .set({
          saldo: sql`${C.saldo} + ${delta}`,
          aplicados: sql`array_remove(${marcas}, ${movimientoId}::text)`,
        })
        .where(
          and(
            eq(C.businessId, empresa),
            eq(C.customerId, customerId),
            sql`${movimientoId}::text = any(${marcas})`,
          ),
        ),
    );
  }

  async listarConMarcas(limite: number): Promise<SaldoFavorClienteData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(C)
        .where(and(eq(C.businessId, empresa), sql`cardinality(${marcas}) > 0`))
        .orderBy(asc(C.seq))
        .limit(limite),
    );
    return filas.map(planoCliente);
  }

  async quitarMarcas(id: string, movimientoIds: readonly string[]): Promise<void> {
    if (movimientoIds.length === 0) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(C)
        .set({
          aplicados: sql`array(select x from unnest(${marcas}) as x where x not in (${listaSql(movimientoIds)}))`,
        })
        .where(and(eq(C.businessId, empresa), eq(C.id, id))),
    );
  }
}

/** Auxiliar del saldo a favor sobre Postgres. El índice único (origen, tipo) hace idempotente la reserva. */
@Injectable()
export class SaldoFavorMovimientoPgRepository implements SaldoFavorMovimientoRepository {
  constructor(private readonly pg: PostgresService) {}

  async reservar(datos: NuevoMovimientoSaldoFavor): Promise<SaldoFavorMovimientoData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(M)
        .values({
          id: nuevoId(),
          businessId: empresa,
          customerId: datos.customerId ?? null,
          tipo: datos.tipo,
          amount: datos.amount,
          sourceType: datos.sourceType,
          sourceId: datos.sourceId,
          sedeId: datos.sedeId ?? null,
          fecha: datos.fecha,
          memo: datos.memo?.trim() ?? null,
          aplicado: datos.aplicado ?? false,
        })
        .onConflictDoNothing({ target: [M.businessId, M.sourceType, M.sourceId, M.tipo] })
        .returning(),
    );
    return fila ? planoMovimiento(fila) : null;
  }

  async buscarPorOrigen(
    sourceType: string,
    sourceId: string,
    tipo: TipoMovimientoSaldoFavor,
  ): Promise<SaldoFavorMovimientoData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(M)
        .where(
          and(eq(M.businessId, empresa), eq(M.sourceType, sourceType), eq(M.sourceId, sourceId), eq(M.tipo, tipo)),
        ),
    );
    return fila ? planoMovimiento(fila) : null;
  }

  async listarSinAplicar(antesDe: Date, limite: number): Promise<SaldoFavorMovimientoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(M)
        .where(and(eq(M.businessId, empresa), eq(M.aplicado, false), isNotNull(M.customerId), lt(M.createdAt, antesDe)))
        .orderBy(asc(M.createdAt), asc(M.seq))
        .limit(limite),
    );
    return filas.map(planoMovimiento);
  }

  /** Solo trae el `_id` de los confirmados (la consulta Mongo hacía `select('_id')`). */
  async listarConfirmadosAntesDe(ids: readonly string[], antesDe: Date): Promise<SaldoFavorMovimientoData[]> {
    if (ids.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: M.id })
        .from(M)
        .where(and(eq(M.businessId, empresa), inArray(M.id, [...ids]), eq(M.aplicado, true), lt(M.createdAt, antesDe))),
    );
    return filas.map((f) => aPlanoPg<SaldoFavorMovimientoData>(f));
  }

  async confirmar(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(M)
        .set({ aplicado: true })
        .where(and(eq(M.businessId, empresa), eq(M.id, id))),
    );
  }

  async eliminar(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(M).where(and(eq(M.businessId, empresa), eq(M.id, id))));
  }

  async netoPorCliente(): Promise<{ customerId: string | null; neto: number }[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({
          customerId: M.customerId,
          neto: sql<string>`coalesce(sum(case when ${M.tipo} = 'consumo' then -${M.amount} else ${M.amount} end), 0)`,
        })
        .from(M)
        .where(eq(M.businessId, empresa))
        .groupBy(M.customerId),
    );
    return filas.map((f) => ({ customerId: f.customerId ?? null, neto: Number(f.neto) }));
  }
}
