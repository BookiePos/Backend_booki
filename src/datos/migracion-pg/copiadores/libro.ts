import { and, eq, sql } from 'drizzle-orm';
import {
  ledgerAccounts,
  ledgerConciliacionPendientes,
  ledgerCounters,
  ledgerJournalEntries as E,
  ledgerJournalLines as L,
} from '../../../modules/core-ledger/infrastructure/postgres/core-ledger.schema';
import { directo } from '../definir';
import { filaDirecta, idComoTexto, idDeterminista } from '../mapeo';
import { sumarEnPg } from '../verificacion';
import type { ContextoMapeo, Copiador, Documento, ResultadoMapeo, Verificacion } from '../tipos';

/** Clave del consecutivo de asientos (uno por empresa): la misma de `asiento.*-repository`. */
const CONTADOR_ASIENTOS = 'ledger:asiento';

/** Dos importes iguales salvo el ruido del double (0,1 + 0,2). */
const casiIguales = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6;

const numero = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));

/**
 * Asiento de Mongo (con `lines` embebido) → cabecera + renglones.
 *
 * El libro es inmutable y la base exige débitos = créditos: un asiento viejo
 * descuadrado NO se copia ni se arregla, se reporta con su `_id`. Se revisan tres
 * cosas antes de tocar Postgres: renglones cuadrados, cabecera cuadrada y
 * cabecera = suma de renglones (el `CHECK` solo ve la cabecera). Así tampoco
 * llega a medias (cabecera sin renglones).
 */
function mapearAsiento(doc: Documento, ctx: ContextoMapeo): ResultadoMapeo {
  const cab = filaDirecta(E, doc, ctx, { aparte: ['lines'] });
  const problemas = [...cab.problemas];
  const crudos = Array.isArray(doc.lines) ? (doc.lines as Documento[]) : [];
  const idAsiento = typeof cab.fila.id === 'string' ? cab.fila.id : '';

  const filas: ResultadoMapeo['filas'] = [{ tabla: E, fila: cab.fila }];
  let debitos = 0;
  let creditos = 0;
  crudos.forEach((l, posicion) => {
    const r = filaDirecta(L, { ...l, _id: undefined }, ctx, {
      fijas: { id: idDeterminista('renglon', idAsiento, String(posicion)), entryId: idAsiento, position: posicion },
    });
    problemas.push(...r.problemas.map((p) => `renglón ${posicion}: ${p}`));
    debitos += numero(r.fila.debit);
    creditos += numero(r.fila.credit);
    filas.push({ tabla: L, fila: r.fila });
  });

  const totalDebito = numero(cab.fila.totalDebit);
  const totalCredito = numero(cab.fila.totalCredit);
  if (!casiIguales(totalDebito, totalCredito)) {
    problemas.push(`asiento descuadrado: totalDebit ${totalDebito} ≠ totalCredit ${totalCredito}`);
  }
  if (!casiIguales(debitos, creditos)) {
    problemas.push(`asiento descuadrado: los renglones suman débito ${debitos} ≠ crédito ${creditos}`);
  }
  if (!casiIguales(totalDebito, debitos) || !casiIguales(totalCredito, creditos)) {
    problemas.push(
      `la cabecera (${totalDebito}/${totalCredito}) no coincide con los renglones (${debitos}/${creditos})`,
    );
  }
  return { filas, problemas };
}

/** Mayor n de los `AS-n` de Mongo en la empresa (0 si no hay). */
async function mayorAsientoMongo(c: Parameters<Verificacion['mongo']>[0]): Promise<number> {
  const [r] = await c.fuente.agregar(c.base, 'ledger_journal_entries', [
    { $match: { number: { $regex: '^AS-[0-9]+$' } } },
    { $group: { _id: null, max: { $max: { $toInt: { $substrCP: ['$number', 3, 20] } } } } },
  ]);
  return Number(r?.max ?? 0);
}

/** Mayor n de los `AS-n` ya copiados en Postgres (0 si no hay). */
const MAYOR_ASIENTO_PG = (empresa: string) =>
  sql`coalesce((select max(substring(${E.number} from 4)::bigint) from ${E}
    where ${E.businessId} = ${empresa} and ${E.number} ~ '^AS-[0-9]+$'), 0)`;

/**
 * El siguiente AS-n debe ser el mismo en las dos bases. En Mongo: `$inc` del contador
 * (o, sin contador, mayor + 1); si el contador quedó atrás, el índice único de `number`
 * obliga a reintentar hasta pasar el mayor. O sea, `greatest(contador, mayor) + 1`.
 * En Postgres: `seq + 1` de `ledger_counters` (o, sin fila, mayor + 1).
 */
const siguienteConsecutivo: Verificacion = {
  nombre: 'siguiente consecutivo AS-n',
  async mongo(c) {
    const [contador] = await c.fuente.agregar(c.base, 'counters', [{ $match: { _id: CONTADOR_ASIENTOS } }]);
    return Math.max(numero(contador?.seq), await mayorAsientoMongo(c)) + 1;
  },
  async pg(c) {
    const empresa = c.businessId!;
    const [fila] = await c.tx
      .select({ seq: ledgerCounters.seq })
      .from(ledgerCounters)
      .where(and(eq(ledgerCounters.businessId, empresa), eq(ledgerCounters.clave, CONTADOR_ASIENTOS)));
    if (fila) return fila.seq + 1;
    const r = (await c.tx.execute(sql`select ${MAYOR_ASIENTO_PG(empresa)} + 1 as n`)) as unknown as
      | Array<{ n: string }>
      | { rows: Array<{ n: string }> };
    return Number((Array.isArray(r) ? r : r.rows)[0]?.n ?? 1);
  },
};

/** Libro cuadrado: débitos − créditos de todos los renglones copiados debe ser 0 (en Mongo lo es por definición). */
const libroCuadrado: Verificacion = {
  nombre: 'libro cuadrado (débitos − créditos)',
  mongo: async () => 0,
  async pg(c) {
    return (await sumarEnPg(L, L.debit, c)) - (await sumarEnPg(L, L.credit, c));
  },
};

/**
 * Un contador copiado nunca queda por debajo del de Mongo (puede quedar por encima: se sube
 * al mayor consecutivo existente). Mongo = 0 contadores atrasados; Postgres = los que lo están.
 */
const contadoresNoBajan: Verificacion = {
  nombre: 'contadores por debajo de Mongo',
  mongo: async () => 0,
  async pg(c) {
    const deMongo = await c.fuente.agregar(c.base, 'counters', [{ $match: { _id: { $regex: '^ledger:' } } }]);
    const filas = await c.tx.select().from(ledgerCounters).where(eq(ledgerCounters.businessId, c.businessId!));
    const enPg = new Map(filas.map((f) => [f.clave, f.seq]));
    return deMongo.filter((d) => (enPg.get(idComoTexto(d._id) ?? '') ?? -1) < numero(d.seq)).length;
  },
};

/** Asientos reversados: el importe no cambia al reversar, así que las sumas no lo verían. */
const reversados: Verificacion = {
  nombre: 'asientos con reversedBy',
  mongo: (c) => c.fuente.contar(c.base, 'ledger_journal_entries', { reversedBy: { $nin: [null, ''] } }),
  async pg(c) {
    const [f] = await c.tx.select({ n: sql<string>`count(nullif(${E.reversedBy}, ''))` }).from(E).where(eq(E.businessId, c.businessId!));
    return Number(f?.n ?? 0);
  },
};

/** core-ledger: cuentas, asientos con renglones, contadores y pendientes de conciliación. */
export const copiadoresLibro: Copiador[] = [
  directo({ nombre: 'ledger_accounts', alcance: 'empresa', coleccion: 'ledger_accounts', tabla: ledgerAccounts }),
  {
    nombre: 'ledger_journal_entries',
    alcance: 'empresa',
    coleccion: 'ledger_journal_entries',
    tabla: E,
    sumas: ['totalDebit', 'totalCredit'],
    hijas: [{ tabla: L, arreglo: 'lines', sumas: ['debit', 'credit'] }],
    mapear: mapearAsiento,
    verificaciones: [libroCuadrado, reversados, siguienteConsecutivo],
  },
  {
    // `counters` también guarda las claves de ventas (`sale:<sedeId>`…): aquí solo las del libro.
    nombre: 'ledger_counters',
    alcance: 'empresa',
    coleccion: 'counters',
    filtro: { _id: { $regex: '^ledger:' } },
    tabla: ledgerCounters,
    clavePg: ledgerCounters.clave,
    verificaciones: [contadoresNoBajan],
    mapear(doc, ctx) {
      const clave = idComoTexto(doc._id) ?? '';
      const { fila, problemas } = filaDirecta(ledgerCounters, doc, ctx, {
        fijas: { id: idDeterminista('contador', ctx.businessId ?? '', clave), clave },
      });
      return { filas: [{ tabla: ledgerCounters, fila }], problemas };
    },
    // Nunca baja un contador: `seq = greatest(lo que ya hay, lo que trae Mongo)`.
    alConflicto: () => ({ seq: sql`greatest(${ledgerCounters.seq}, excluded.seq)` }),
    // `seq = greatest(contador de Mongo, mayor AS-n copiado)`. Nunca «mayor + 1»: el siguiente saldría mayor + 2.
    async despues(tx, ctx) {
      const empresa = ctx.businessId!;
      await tx.execute(sql`
        insert into ${ledgerCounters} (id, business_id, clave, seq)
        select ${idDeterminista('contador', empresa, CONTADOR_ASIENTOS)}, ${empresa}, ${CONTADOR_ASIENTOS}, m.mayor
        from (select ${MAYOR_ASIENTO_PG(empresa)} as mayor) m
        where m.mayor > 0
        on conflict (business_id, clave) do update set seq = greatest("ledger_counters"."seq", excluded.seq)`);
    },
  },
  directo({
    nombre: 'ledger_conciliacion_pendientes',
    alcance: 'empresa',
    coleccion: 'ledger_conciliacion_pendientes',
    tabla: ledgerConciliacionPendientes,
    sumas: ['intentos'],
  }),
];
