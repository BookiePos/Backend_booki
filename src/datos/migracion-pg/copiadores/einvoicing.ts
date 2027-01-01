import { and, eq, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { valoresNuevos as valoresDocumento } from '../../../modules/einvoicing/infrastructure/postgres/documento-electronico.pg-repository';
import { valoresNuevos as valoresNomina } from '../../../modules/einvoicing/infrastructure/postgres/documento-nomina.pg-repository';
import {
  einvoicingHabilitaciones,
  electronicDocuments as D,
  payrollEDocuments as N,
  payrollHabilitaciones,
} from '../../../modules/einvoicing/infrastructure/postgres/einvoicing.schema';
import { salesCounters } from '../../../modules/sales/infrastructure/postgres/sales.schema';
import { directo } from '../definir';
import { avisarSobrantes, filaDirecta, idComoTexto, normalizar } from '../mapeo';
import {
  contadoresMongo,
  idContador,
  numero,
  subirContador,
  sumaMongoContraPg,
  verificacionesDeContadores,
} from './apoyo';
import type { ContextoMapeo, ContextoVerificacion, Copiador, Documento, ResultadoMapeo } from '../tipos';

/**
 * Factura y nómina electrónica. Son documentos fiscales: CUFE/CUNE, XML, números,
 * prefijos y totales se copian TAL CUAL. La fila es la de `valoresNuevos` de cada
 * repositorio (columnas conocidas, defaults de líneas y asignaciones, referencias
 * como cadena) más `createdAt`/`updatedAt` de Mongo. Si el repositorio cambiaría
 * el prefijo (trim/mayúsculas), el documento NO se copia: se reporta.
 *
 * `jsonb`: las fechas (Date) de los Mixed quedan como texto ISO, que es lo que
 * `aPlanoEinv` revive al leer; `respuestaDian` y `conjunto` NO se reviven
 * (`SIN_REVIVIR`): allí los servicios ya guardaban texto ISO.
 */
function mapearFiscal(
  tabla: PgTable,
  valores: (datos: Documento, empresa: string) => Record<string, unknown>,
): (doc: Documento, ctx: ContextoMapeo) => ResultadoMapeo {
  return (doc, ctx) => {
    const n = normalizar(doc) as Documento;
    const v = valores(n, ctx.businessId ?? '');
    // `valores` solo toma las columnas conocidas: lo demás se avisa aquí.
    avisarSobrantes(tabla, n, ctx);
    const problemas: string[] = [];
    if (typeof n.prefix === 'string' && v.prefix !== n.prefix) {
      problemas.push(`prefix «${n.prefix}» sin normalizar (trim/mayúsculas): un prefijo DIAN no se reescribe`);
    }
    const r = filaDirecta(tabla, { ...v, _id: doc._id, createdAt: doc.createdAt, updatedAt: doc.updatedAt }, ctx);
    return { filas: [{ tabla, fila: r.fila }], problemas: [...problemas, ...r.problemas] };
  };
}

// ─── Folios (`fe:*`, `nomina:*` de `counters`) → `sales_counters` ───────────────

/** `nc:<sede>` es el contador antiguo de notas crédito: ya nadie lo lee, pero se copia para no perderlo. */
const FILTRO_FOLIOS: Documento = { _id: { $regex: '^(fe|nc|nomina):' } };
const FOLIOS_PG = sql`${salesCounters.clave} ~ '^(fe|nc|nomina):'`;

/** Mayor número de nómina electrónica por `(nitNorm, prefijo)` en Mongo: clave del contador → mayor. */
async function mayoresNominaMongo(c: ContextoVerificacion): Promise<Map<string, number>> {
  const filas = await c.fuente.agregar(c.base, 'payroll_e_documents', [
    { $match: { 'emisor.nitNorm': { $type: 'string' } } },
    { $group: { _id: { nit: '$emisor.nitNorm', prefijo: '$prefix' }, max: { $max: '$number' } } },
  ]);
  return new Map(
    filas.map((f) => {
      const k = f._id as { nit: string; prefijo: string };
      return [`nomina:${k.nit}:${k.prefijo}`, numero(f.max)];
    }),
  );
}

/**
 * El `seq` que Mongo deja efectivo en cada folio:
 *   - `nomina:<nit>:<prefijo>`: `greatest(contador, mayor número emitido)`; el servicio
 *     reintenta con el siguiente número cuando choca con `nomina_consecutivo_unico`.
 *   - `fe:*`: el contador tal cual. El número es `rangoDesde + seq − 1` y el desfase con
 *     lo emitido lo corrige el servicio al chocar (`subirContador`), igual en las dos bases.
 */
async function foliosEsperados(c: ContextoVerificacion): Promise<Map<string, number>> {
  const m = await contadoresMongo(c, FILTRO_FOLIOS);
  for (const [clave, mayor] of await mayoresNominaMongo(c)) {
    if (mayor > 0) m.set(clave, Math.max(m.get(clave) ?? 0, mayor));
  }
  return m;
}

const sumaTotalNomina = (campo: string) =>
  sumaMongoContraPg({
    nombre: `suma totales.${campo}`,
    coleccion: 'payroll_e_documents',
    rutaMongo: `totales.${campo}`,
    tabla: N,
    expresion: sql`(${N.totales} ->> ${campo})::numeric`,
  });

export const copiadoresEinvoicing: Copiador[] = [
  {
    nombre: 'electronic_documents',
    alcance: 'empresa',
    coleccion: 'electronic_documents',
    tabla: D,
    sumas: ['total', 'taxableBase', 'ivaTotal', 'discountTotal', 'payableAmount', 'taxInclusiveAmount', 'number'],
    mapear: mapearFiscal(D, (d, e) => valoresDocumento(d as never, e) as Record<string, unknown>),
    verificaciones: [
      {
        // Ningún CUFE/CUDE se pierde: documentos que lo traen en Mongo = los que lo traen en Postgres.
        nombre: 'documentos con CUFE',
        mongo: (c) => c.fuente.contar(c.base, 'electronic_documents', { cufe: { $type: 'string' } }),
        pg: async (c) => {
          const [f] = await c.tx.select({ n: sql<string>`count(${D.cufe})` }).from(D).where(eq(D.businessId, c.businessId!));
          return Number(f?.n ?? 0);
        },
      },
    ],
  },
  {
    nombre: 'payroll_e_documents',
    alcance: 'empresa',
    coleccion: 'payroll_e_documents',
    tabla: N,
    sumas: ['number'],
    mapear: mapearFiscal(N, (d, e) => valoresNomina(d, e) as Record<string, unknown>),
    verificaciones: [sumaTotalNomina('devengadosCentavos'), sumaTotalNomina('deduccionesCentavos'), sumaTotalNomina('comprobanteCentavos')],
  },
  directo({ nombre: 'einvoicing_habilitaciones', alcance: 'empresa', coleccion: 'einvoicing_habilitaciones', tabla: einvoicingHabilitaciones }),
  directo({ nombre: 'payroll_habilitaciones', alcance: 'empresa', coleccion: 'payroll_habilitaciones', tabla: payrollHabilitaciones }),
  {
    // Comparten `sales_counters` con ventas (como en Mongo comparten `counters`): aquí solo `fe:*` y `nomina:*`.
    nombre: 'folios_einvoicing',
    alcance: 'empresa',
    coleccion: 'counters',
    filtro: FILTRO_FOLIOS,
    filtroPg: FOLIOS_PG,
    clavePg: salesCounters.clave,
    tabla: salesCounters,
    mapear(doc, ctx) {
      const clave = idComoTexto(doc._id) ?? '';
      const { fila, problemas } = filaDirecta(salesCounters, doc, ctx, {
        fijas: { id: idContador(ctx.businessId ?? '', clave), clave },
      });
      return { filas: [{ tabla: salesCounters, fila }], problemas };
    },
    // Nunca baja un folio.
    alConflicto: () => ({ seq: sql`greatest(${salesCounters.seq}, excluded.seq)` }),
    // Nómina: `seq = greatest(contador, mayor número copiado)` por (NIT, prefijo). Nunca «mayor + 1».
    async despues(tx, ctx) {
      const empresa = ctx.businessId!;
      const filas = await tx
        .select({ nit: sql<string>`${N.emisor} ->> 'nitNorm'`, prefijo: N.prefix, mayor: sql<string>`max(${N.number})` })
        .from(N)
        .where(and(eq(N.businessId, empresa), sql`(${N.emisor} ->> 'nitNorm') is not null`))
        .groupBy(sql`${N.emisor} ->> 'nitNorm'`, N.prefix);
      for (const f of filas) await subirContador(tx, empresa, `nomina:${f.nit}:${f.prefijo}`, Number(f.mayor));
    },
    verificaciones: verificacionesDeContadores(foliosEsperados, FOLIOS_PG),
  },
];
