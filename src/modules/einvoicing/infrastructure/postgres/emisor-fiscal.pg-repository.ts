import { Injectable } from '@nestjs/common';
import { and, count, eq, isNotNull, isNull, ne, or, getTableColumns } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { DatosEmisor } from '../../domain/emisor-fiscal';
import type { EmisorFiscalData, EmisorFiscalRepository } from '../../domain/repositories/emisor-fiscal.repository';
import { fiscalEmitters as E } from '../../../sedes/infrastructure/postgres/sedes.schema';
import { aPlanoEinv, insertarTraduciendo } from './comun';

/**
 * Columnas sin `businessId`. Los secretos (`facturaPin`, `nominaPin`,
 * `certPasswordCifrada`, cifrados en jsonb con la forma `{ iv, tag, data, v }`)
 * son `select: false` en Mongo: solo se leen con `conSecretos`.
 */
const { businessId: _b, ...CON_SECRETOS } = getTableColumns(E);
const { facturaPin: _fp, nominaPin: _np, certPasswordCifrada: _cp, ...LEGIBLES } = CON_SECRETOS;

/** Columnas que un `$set`/`$unset` puede tocar (el resto lo ignora, como el `strict` de Mongoose). */
const ESCRIBIBLES = new Set(Object.keys(CON_SECRETOS).filter((c) => c !== 'id' && c !== 'createdAt' && c !== 'updatedAt'));
const COLUMNAS = CON_SECRETOS as Record<string, PgColumn>;

const DUPLICADOS = {
  fiscal_emitters_nit_norm_unico: { keyPattern: { nitNorm: 1 as const }, nombreMongo: 'nit_norm_unico' },
};

/** `trim` de Mongoose en los textos (y `lowercase` del correo); fechas a `Date`. */
function normalizar(campos: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(campos)) {
    if (!ESCRIBIBLES.has(k) || v === undefined) continue;
    const col = COLUMNAS[k]!;
    if (col.columnType === 'PgTimestamp' && v !== null && !(v instanceof Date)) out[k] = new Date(v as string);
    else out[k] = typeof v === 'string' && k !== 'nitNorm' ? v.trim() : v;
  }
  if (typeof out.emailFacturacion === 'string') out.emailFacturacion = out.emailFacturacion.toLowerCase();
  return out;
}

const plano = (fila: object): EmisorFiscalData => aPlanoEinv<EmisorFiscalData>(fila);

/** Emisores fiscales sobre Postgres (`app.fiscal_emitters`, la tabla de `sedes.schema.ts`). */
@Injectable()
export class EmisorFiscalPgRepository implements EmisorFiscalRepository {
  constructor(private readonly pg: PostgresService) {}

  private porId(empresa: string, id: string) {
    return and(eq(E.businessId, empresa), eq(E.id, id));
  }

  async buscarPorId(id: string, opciones: { conSecretos?: boolean } = {}): Promise<EmisorFiscalData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select(opciones.conSecretos ? CON_SECRETOS : LEGIBLES)
        .from(E)
        .where(this.porId(empresa, id)),
    );
    return fila ? plano(fila) : null;
  }

  async buscarPorNit(nitNorm: string): Promise<EmisorFiscalData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select(LEGIBLES)
        .from(E)
        .where(and(eq(E.businessId, empresa), eq(E.nitNorm, nitNorm))),
    );
    return fila ? plano(fila) : null;
  }

  async crear(datos: DatosEmisor): Promise<EmisorFiscalData> {
    const empresa = empresaParaConsulta();
    const valores = normalizar({ ...datos }) as typeof E.$inferInsert;
    const [fila] = await insertarTraduciendo(
      () =>
        this.pg.tenantTx((tx) =>
          tx
            .insert(E)
            .values({ ...valores, id: nuevoId(), businessId: empresa })
            .returning(LEGIBLES),
        ),
      DUPLICADOS,
    );
    return plano(fila!);
  }

  async actualizar(id: string, poner: Record<string, unknown>, quitar: readonly string[] = []): Promise<void> {
    const cambios: Record<string, unknown> = normalizar(poner);
    for (const c of quitar) if (ESCRIBIBLES.has(c)) cambios[c] = null;
    if (Object.keys(cambios).length === 0) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.update(E).set(cambios).where(this.porId(empresa, id)));
  }

  async marcarSetAprobado(id: string, poner: Record<string, unknown>): Promise<void> {
    const cambios = normalizar(poner);
    if (Object.keys(cambios).length === 0) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(E)
        .set(cambios)
        .where(and(this.porId(empresa, id), eq(E.tipoAmbiente, '2'))),
    );
  }

  async contarQueEmiten(): Promise<number> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: count() })
        .from(E)
        .where(
          and(
            eq(E.businessId, empresa),
            or(eq(E.habilitado, true), and(isNotNull(E.facturaTestSetId), ne(E.facturaTestSetId, ''))),
          ),
        ),
    );
    return Number(fila?.n ?? 0);
  }

  async reemplazarCertificado(
    id: string,
    certPathAnterior: string | null,
    poner: Record<string, unknown>,
    quitar: readonly string[],
  ): Promise<boolean> {
    const cambios: Record<string, unknown> = normalizar(poner);
    for (const c of quitar) if (ESCRIBIBLES.has(c)) cambios[c] = null;
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .update(E)
        // Sin nada que cambiar, Mongo igual cuenta el documento: se toca `updatedAt`.
        .set(Object.keys(cambios).length > 0 ? cambios : { updatedAt: new Date() })
        .where(
          and(
            this.porId(empresa, id),
            certPathAnterior === null ? isNull(E.certPath) : eq(E.certPath, certPathAnterior),
          ),
        )
        .returning({ id: E.id }),
    );
    return filas.length > 0;
  }

  async certPathDe(id: string): Promise<string | undefined> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select({ certPath: E.certPath }).from(E).where(this.porId(empresa, id)),
    );
    return fila?.certPath ?? undefined;
  }

  async marcarAvisoCertificado(id: string, aviso: string | null, ahora: Date): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(E)
        .set(
          aviso
            ? { certAviso: aviso as 'por-vencer' | 'vencido', certAvisoAt: ahora }
            : { certAviso: null, certAvisoAt: null },
        )
        .where(this.porId(empresa, id)),
    );
  }

  async listarConCertificado(): Promise<Pick<EmisorFiscalData, 'id' | 'certVenceAt' | 'certAviso'>[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: E.id, certVenceAt: E.certVenceAt, certAviso: E.certAviso })
        .from(E)
        .where(and(eq(E.businessId, empresa), isNotNull(E.certPath)))
        .orderBy(E.createdAt, E.id),
    );
    return filas.map((e) => ({ id: e.id, certVenceAt: e.certVenceAt ?? undefined, certAviso: e.certAviso ?? undefined }));
  }
}
