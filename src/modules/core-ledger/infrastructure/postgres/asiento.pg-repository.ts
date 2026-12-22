import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lte, notInArray, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import {
  AsientoYaReversadoError,
  OrigenVivoDuplicadoError,
  type AsientoData,
  type FiltroAsientos,
  type FiltroTotalesPorCuenta,
  type NuevoAsiento,
  type RenglonAsiento,
  type TotalCuenta,
  type TotalCuentaSede,
} from '../../domain/asiento';
import type { AsientoRepository } from '../../domain/repositories/asiento.repository';
import { ledgerCounters, ledgerJournalEntries as E, ledgerJournalLines as L } from './core-ledger.schema';

/** Clave del consecutivo de asientos (uno por empresa). */
const CONTADOR_ASIENTOS = 'ledger:asiento';
/** Choques seguidos sobre `number` antes de rendirse. */
const INTENTOS_NUMERO = 5;

const IDX_NUMERO = 'ledger_journal_entries_business_number_uq';
const IDX_ORIGEN_VIVO = 'ledger_journal_entries_origen_vivo_unico';
const IDX_UNA_REVERSA = 'ledger_journal_entries_una_reversa_por_asiento';

/**
 * Nombre del índice único violado (23505), o `null` si el error no es un
 * duplicado. Drizzle envuelve el error del driver: se busca en `cause`.
 */
function indiceDuplicado(err: unknown): string | null {
  let actual: unknown = err;
  for (let i = 0; i < 3 && actual && typeof actual === 'object'; i++) {
    const e = actual as { code?: unknown; constraint_name?: unknown; constraint?: unknown; message?: unknown };
    if (e.code === '23505') {
      const nombre = e.constraint_name ?? e.constraint;
      if (typeof nombre === 'string') return nombre;
      const msg = String(e.message ?? '');
      return [IDX_NUMERO, IDX_ORIGEN_VIVO, IDX_UNA_REVERSA].find((n) => msg.includes(n)) ?? '';
    }
    actual = (actual as { cause?: unknown }).cause;
  }
  return null;
}

type FilaAsiento = typeof E.$inferSelect;
type FilaRenglon = typeof L.$inferSelect;

function aRenglon(f: FilaRenglon): RenglonAsiento {
  return {
    accountCode: f.accountCode,
    accountName: f.accountName,
    debit: f.debit,
    credit: f.credit,
    ...(f.sedeId ? { sedeId: f.sedeId } : {}),
    ...(f.memo != null ? { memo: f.memo } : {}),
  };
}

function aAsiento(f: FilaAsiento, renglones: FilaRenglon[]): AsientoData {
  const { businessId: _b, ...resto } = f;
  const plano: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(resto)) if (v !== null && v !== undefined) plano[k] = v;
  return {
    ...plano,
    id: f.id,
    _id: f.id,
    lines: renglones.sort((a, b) => a.position - b.position).map(aRenglon),
    reversalOf: f.reversalOf ?? null,
    reversedBy: f.reversedBy ?? null,
  } as unknown as AsientoData;
}

const recortar = (v: string | undefined): string | undefined => (v === undefined ? v : v.trim());

/**
 * Libro diario sobre Postgres (`app.ledger_journal_entries` + `..._lines`).
 * Las consultas, el contador atómico de consecutivos y los índices únicos de
 * idempotencia son los de la versión Mongo. NO expone actualizar ni borrar
 * asientos; el único update es marcar `reversed_by` del original.
 */
@Injectable()
export class AsientoPgRepository implements AsientoRepository {
  constructor(private readonly pg: PostgresService) {}

  /** Arma los asientos con sus renglones (segunda consulta en la misma `tx`). */
  private async conRenglones(tx: TxPg, filas: FilaAsiento[], empresa: string): Promise<AsientoData[]> {
    if (filas.length === 0) return [];
    const renglones = await tx
      .select()
      .from(L)
      .where(
        and(
          eq(L.businessId, empresa),
          inArray(
            L.entryId,
            filas.map((f) => f.id),
          ),
        ),
      );
    const porAsiento = new Map<string, FilaRenglon[]>();
    for (const r of renglones) porAsiento.set(r.entryId, [...(porAsiento.get(r.entryId) ?? []), r]);
    return filas.map((f) => aAsiento(f, porAsiento.get(f.id) ?? []));
  }

  /**
   * Siguiente consecutivo AS-n, de un contador atómico por empresa. Corre en su
   * propia transacción: como el `$inc` de Mongo, el número gastado no se
   * devuelve si el insert del asiento falla.
   *
   * Primero el `update … seq + 1` (el caso normal: una fila, sin recorrer
   * asientos). Solo si el contador no existe se estrena con el mayor AS-n
   * existente + 1, como hacía `mayorConsecutivo` en Mongo; el `on conflict`
   * cubre a dos posteos que lo estrenan a la vez. Calcular el máximo en cada
   * posteo recorría todos los asientos de la empresa (auditor-dinero).
   */
  private async siguienteNumero(): Promise<string> {
    const empresa = empresaParaConsulta();
    const seq = await this.pg.tenantTx(async (tx) => {
      const [existente] = await tx
        .update(ledgerCounters)
        .set({ seq: sql`${ledgerCounters.seq} + 1` })
        .where(and(eq(ledgerCounters.businessId, empresa), eq(ledgerCounters.clave, CONTADOR_ASIENTOS)))
        .returning({ seq: ledgerCounters.seq });
      if (existente) return existente.seq;
      const mayor = sql`coalesce((select max(substring(${E.number} from 4)::bigint) from ${E}
        where ${E.businessId} = ${empresa} and ${E.number} ~ '^AS-[0-9]+$'), 0) + 1`;
      const [fila] = await tx
        .insert(ledgerCounters)
        .values({ id: nuevoId(), businessId: empresa, clave: CONTADOR_ASIENTOS, seq: mayor as unknown as number })
        .onConflictDoUpdate({
          target: [ledgerCounters.businessId, ledgerCounters.clave],
          set: { seq: sql`${ledgerCounters.seq} + 1` },
        })
        .returning({ seq: ledgerCounters.seq });
      return fila!.seq;
    });
    return `AS-${String(seq).padStart(6, '0')}`;
  }

  /**
   * Crea el asiento (y, si es una reversa, marca al original) en UNA transacción
   * con un consecutivo nuevo. Si el número ya está tomado reintenta con el
   * siguiente; los otros dos índices únicos se traducen a errores de dominio.
   */
  private async crearConNumero(doc: NuevoAsiento, reversalOf: string | null): Promise<AsientoData> {
    const empresa = empresaParaConsulta();
    for (let intento = 1; ; intento++) {
      const number = await this.siguienteNumero();
      try {
        return await this.pg.tenantTx(async (tx) => {
          const id = nuevoId();
          const [fila] = await tx
            .insert(E)
            .values({
              id,
              businessId: empresa,
              number,
              date: doc.date,
              sourceType: doc.sourceType.trim(),
              sourceId: recortar(doc.sourceId),
              memo: recortar(doc.memo),
              totalDebit: doc.totalDebit,
              totalCredit: doc.totalCredit,
              reversalOf,
              reversedBy: null,
              createdByEmail: recortar(doc.createdByEmail),
            })
            .returning();
          const renglones = await tx
            .insert(L)
            .values(
              doc.lines.map((l, position) => ({
                id: nuevoId(),
                businessId: empresa,
                entryId: id,
                position,
                accountCode: l.accountCode.trim(),
                accountName: l.accountName.trim(),
                debit: l.debit ?? 0,
                credit: l.credit ?? 0,
                sedeId: l.sedeId ?? null,
                memo: recortar(l.memo) ?? null,
              })),
            )
            .returning();
          // Único puntero mutable permitido: marcar el original como reversado,
          // en la misma transacción que el contra-asiento.
          if (reversalOf) {
            await tx
              .update(E)
              .set({ reversedBy: id })
              .where(and(eq(E.businessId, empresa), eq(E.id, reversalOf)));
          }
          return aAsiento(fila!, renglones);
        });
      } catch (err) {
        const indice = indiceDuplicado(err);
        if (indice === IDX_NUMERO && intento < INTENTOS_NUMERO) continue;
        if (indice === IDX_ORIGEN_VIVO) throw new OrigenVivoDuplicadoError(err);
        if (indice === IDX_UNA_REVERSA) throw new AsientoYaReversadoError();
        throw err;
      }
    }
  }

  async registrar(asiento: NuevoAsiento): Promise<AsientoData> {
    return this.crearConNumero(asiento, null);
  }

  async reversar(originalId: string, contra: NuevoAsiento): Promise<AsientoData> {
    try {
      return await this.crearConNumero(contra, originalId);
    } catch (err) {
      if (!(err instanceof AsientoYaReversadoError)) throw err;
      // El índice `una_reversa_por_asiento` rechazó un segundo contra-asiento:
      // ya existe uno. Si el original quedó sin marcar (datos copiados o una
      // reversa vieja a medias), se repara el puntero para que deje de contar
      // como vivo. Si la reparación falla, ese error sube.
      const empresa = empresaParaConsulta();
      await this.pg.tenantTx(async (tx) => {
        const [existente] = await tx
          .select({ id: E.id })
          .from(E)
          .where(and(eq(E.businessId, empresa), eq(E.reversalOf, originalId)))
          .limit(1);
        if (existente) {
          await tx
            .update(E)
            .set({ reversedBy: existente.id })
            .where(and(eq(E.businessId, empresa), eq(E.id, originalId), isNull(E.reversedBy)));
        }
      });
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<AsientoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(E)
        .where(and(eq(E.businessId, empresa), eq(E.id, id)));
      return (await this.conRenglones(tx, filas, empresa))[0] ?? null;
    });
  }

  async buscarVivoPorOrigen(sourceType: string, sourceId: string): Promise<AsientoData | null> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(E)
        .where(
          and(
            eq(E.businessId, empresa),
            eq(E.sourceType, sourceType),
            eq(E.sourceId, sourceId),
            isNull(E.reversalOf),
            isNull(E.reversedBy),
          ),
        )
        .limit(1);
      return (await this.conRenglones(tx, filas, empresa))[0] ?? null;
    });
  }

  async listar(query: FiltroAsientos): Promise<AsientoData[]> {
    const empresa = empresaParaConsulta();
    const condiciones = [eq(E.businessId, empresa)];
    if (query.sedeIds) {
      const ids = query.sedeIds.filter(esIdValido);
      if (ids.length === 0) return [];
      const lista = sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      );
      // Hay renglones y ninguno cae fuera de las sedes: un renglón sin sede
      // (nivel empresa) queda fuera, igual que uno de otra sede.
      condiciones.push(
        sql`exists (select 1 from ${L} where ${L.businessId} = ${empresa} and ${L.entryId} = ${E.id})`,
        sql`not exists (select 1 from ${L} where ${L.businessId} = ${empresa} and ${L.entryId} = ${E.id}
          and (${L.sedeId} is null or ${L.sedeId} not in (${lista})))`,
      );
    }
    if (query.from) condiciones.push(gte(E.date, query.from));
    if (query.to) condiciones.push(lte(E.date, query.to));
    if (query.sourceType) condiciones.push(eq(E.sourceType, query.sourceType));
    if (query.accountCode) {
      condiciones.push(
        sql`exists (select 1 from ${L} where ${L.businessId} = ${empresa} and ${L.entryId} = ${E.id}
          and ${L.accountCode} = ${query.accountCode})`,
      );
    }
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(E)
        .where(and(...condiciones))
        .orderBy(desc(E.date), desc(E.createdAt), desc(E.id))
        .limit(query.limit);
      return this.conRenglones(tx, filas, empresa);
    });
  }

  async renglonesDeOrigenes(
    rango: { from: string; to: string },
    origenes: readonly string[],
    cuenta: string,
  ): Promise<RenglonAsiento[]> {
    if (origenes.length === 0) return [];
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      // Todos los renglones de los asientos que tocan la cuenta (no solo los de la cuenta).
      const filas = await tx
        .select({ renglon: L })
        .from(L)
        .innerJoin(E, and(eq(E.id, L.entryId), eq(E.businessId, L.businessId)))
        .where(
          and(
            eq(E.businessId, empresa),
            gte(E.date, rango.from),
            lte(E.date, rango.to),
            inArray(E.sourceType, [...origenes]),
            sql`exists (select 1 from ${L} where ${L.businessId} = ${empresa} and ${L.entryId} = ${E.id}
              and ${L.accountCode} = ${cuenta})`,
          ),
        )
        .orderBy(asc(E.createdAt), asc(E.id), asc(L.position));
      return filas.map((f) => aRenglon(f.renglon));
    });
  }

  async totalesPorCuenta(query: FiltroTotalesPorCuenta): Promise<TotalCuenta[]> {
    const empresa = empresaParaConsulta();
    const condiciones = [eq(E.businessId, empresa)];
    if (query.from) condiciones.push(gte(E.date, query.from));
    if (query.to) condiciones.push(lte(E.date, query.to));
    if (query.excluirOrigenes?.length) condiciones.push(notInArray(E.sourceType, [...query.excluirOrigenes]));
    if (query.sedeId) condiciones.push(eq(L.sedeId, query.sedeId));
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({
          code: L.accountCode,
          debit: sql<string>`coalesce(sum(${L.debit}), 0)`,
          credit: sql<string>`coalesce(sum(${L.credit}), 0)`,
        })
        .from(L)
        .innerJoin(E, and(eq(E.id, L.entryId), eq(E.businessId, L.businessId)))
        .where(and(...condiciones))
        .groupBy(L.accountCode),
    );
    return filas.map((f) => ({ code: f.code, debit: Number(f.debit), credit: Number(f.credit) }));
  }

  async totalesPorCuentaYSede(hasta: string): Promise<TotalCuentaSede[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({
          code: L.accountCode,
          sedeId: L.sedeId,
          debit: sql<string>`coalesce(sum(${L.debit}), 0)`,
          credit: sql<string>`coalesce(sum(${L.credit}), 0)`,
        })
        .from(L)
        .innerJoin(E, and(eq(E.id, L.entryId), eq(E.businessId, L.businessId)))
        .where(and(eq(E.businessId, empresa), lte(E.date, hasta)))
        .groupBy(L.accountCode, L.sedeId),
    );
    return filas.map((f) => ({
      code: f.code,
      sedeId: f.sedeId ?? null,
      debit: Number(f.debit),
      credit: Number(f.credit),
    }));
  }

  async aniosConMovimiento(): Promise<number[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .selectDistinct({ anio: sql<string>`substr(${E.date}, 1, 4)` })
        .from(E)
        .where(eq(E.businessId, empresa))
        .orderBy(sql`1`),
    );
    return filas.map((r) => Number(r.anio)).filter((n) => Number.isInteger(n));
  }
}
