import { Injectable } from '@nestjs/common';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, esDuplicado } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  CambiosFactura,
  DecisionLineaData,
  FacturaEscaneadaData,
  HistorialData,
  NuevaFacturaEscaneada,
} from '../../domain/factura-escaneada';
import type { InvoiceScanStatus } from '../../domain/invoice-scan.constants';
import type { FacturaEscaneadaRepository } from '../../domain/repositories/factura-escaneada.repository';
import {
  aplicadoDesdeFila,
  cruzaCon,
  decisionesDesdeFila,
  errorDuplicado,
  historialDesdeFila,
  paginasDesdeFila,
} from './comun';
import { invoiceScans as t } from './invoice-scan.schema';

type Fila = typeof t.$inferSelect;

/** Fila → objeto plano de Mongo: sin nulos, con los defaults de los subdocumentos y las fechas de ESOS campos como `Date`. */
function plano(f: Fila): FacturaEscaneadaData {
  const base = aPlanoPg<FacturaEscaneadaData>(f as unknown as Record<string, unknown>);
  return {
    ...base,
    pages: paginasDesdeFila(f.pages ?? []),
    lineDecisions: decisionesDesdeFila(f.lineDecisions ?? []),
    appliedTo: aplicadoDesdeFila(f.appliedTo),
    history: historialDesdeFila(f.history ?? []),
  };
}

/** `trim`/`uppercase` que Mongoose aplica al guardar la ficha del producto nuevo de una decisión. */
function decisionesParaGuardar(ds: DecisionLineaData[]): DecisionLineaData[] {
  return ds.map((d) => {
    const p = d.newProduct;
    if (!p) return d;
    const recorta = <K extends 'name' | 'unit' | 'barcode' | 'purchaseUnit'>(k: K) =>
      typeof p[k] === 'string' ? { [k]: (p[k] as string).trim() } : {};
    return {
      ...d,
      newProduct: {
        ...p,
        ...(typeof p.sku === 'string' ? { sku: p.sku.trim().toUpperCase() } : {}),
        ...recorta('name'),
        ...recorta('unit'),
        ...recorta('barcode'),
        ...recorta('purchaseUnit'),
      },
    };
  });
}

const recortar = (v: string | undefined): string | null => (typeof v === 'string' ? v.trim() : null);

/**
 * Facturas sin sede que ve quien está limitado a sedes: las que subió gente de
 * sus sedes y las viejas que no traen `uploaderSedeIds`.
 */
function sinSedeVisible(sedeIds: readonly string[]): SQL {
  return and(isNull(t.sedeId), or(isNull(t.uploaderSedeIds), cruzaCon(t.uploaderSedeIds, sedeIds)))!;
}

const enSedes = (sedeIds: readonly string[]): SQL => (sedeIds.length ? inArray(t.sedeId, [...sedeIds]) : sql`false`);

/** Facturas escaneadas sobre Postgres (`app.invoice_scans`). Mismas consultas que `FacturaEscaneadaMongoRepository`. */
@Injectable()
export class FacturaEscaneadaPgRepository implements FacturaEscaneadaRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(datos: NuevaFacturaEscaneada): Promise<FacturaEscaneadaData> {
    const empresa = empresaParaConsulta();
    try {
      const [f] = await this.pg.tenantTx((tx) =>
        tx
          .insert(t)
          .values({
            id: nuevoId(),
            businessId: empresa,
            pages: datos.pages,
            status: datos.status,
            extractions: 0,
            draft: datos.draft ?? null,
            supplierDocNumber: recortar(datos.supplierDocNumber),
            invoiceNumber: recortar(datos.invoiceNumber),
            supplierId: datos.supplierId ?? null,
            supplierMatch: datos.supplierMatch ?? 'unknown',
            sedeId: datos.sedeId ?? null,
            uploaderSedeIds: datos.uploaderSedeIds ?? null,
            lineDecisions: decisionesParaGuardar(datos.lineDecisions ?? []),
            appliedTo: datos.appliedTo ?? {},
            history: datos.history,
            error: datos.error ?? null,
            createdByEmail: datos.createdByEmail,
          })
          .returning(),
      );
      return plano(f!);
    } catch (err) {
      if (esDuplicado(err)) throw errorDuplicado('invoice_scans.uniq_applied_invoice');
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<FacturaEscaneadaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx.select().from(t).where(and(eq(t.businessId, empresa), eq(t.id, id))).limit(1),
    );
    return f ? plano(f) : null;
  }

  async listar(filtro: {
    status?: InvoiceScanStatus;
    sedeIds: readonly string[] | null;
  }): Promise<FacturaEscaneadaData[]> {
    const empresa = empresaParaConsulta();
    const condiciones: (SQL | undefined)[] = [eq(t.businessId, empresa)];
    if (filtro.status) condiciones.push(eq(t.status, filtro.status));
    if (filtro.sedeIds) condiciones.push(or(enSedes(filtro.sedeIds), sinSedeVisible(filtro.sedeIds)));
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(t)
        .where(and(...condiciones))
        .orderBy(desc(t.createdAt), desc(t.seq))
        .limit(200),
    );
    return filas.map(plano);
  }

  async buscarHermana(
    de: Pick<FacturaEscaneadaData, 'id' | 'supplierDocNumber' | 'invoiceNumber' | 'sedeId'>,
    sedeIds: readonly string[] | null,
  ): Promise<FacturaEscaneadaData | null> {
    const empresa = empresaParaConsulta();
    // Un valor ausente casa con nulo/ausente, como `campo: null` en Mongo.
    const igual = (col: PgColumn, v: string | undefined): SQL =>
      v === undefined || v === null ? isNull(col) : eq(col, v);
    const condiciones: (SQL | undefined)[] = [
      eq(t.businessId, empresa),
      ne(t.id, de.id),
      igual(t.supplierDocNumber, de.supplierDocNumber),
      igual(t.invoiceNumber, de.invoiceNumber),
      inArray(t.status, ['uploaded', 'extracted', 'failed']),
    ];
    if (sedeIds) {
      condiciones.push(or(...(de.sedeId ? [eq(t.sedeId, de.sedeId)] : []), sinSedeVisible(sedeIds)));
    }
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(t)
        .where(and(...condiciones))
        .orderBy(asc(t.createdAt), asc(t.seq))
        .limit(1),
    );
    return f ? plano(f) : null;
  }

  async actualizar(id: string, cambios: CambiosFactura, historial: readonly HistorialData[] = []): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    // Una sola sentencia que toca SOLO esos campos (y agrega el historial), como el `save()` de
    // Mongoose: una escritura concurrente a otro campo (o la suma de lecturas) no se pisa.
    const set: Record<string, unknown> = {};
    for (const [campo, valor] of Object.entries(cambios) as [keyof CambiosFactura, unknown][]) {
      // `undefined` quita el campo: en Drizzle un `undefined` se ignoraría, va como nulo (o su vacío).
      const v = valor === undefined ? null : valor;
      switch (campo) {
        case 'pages':
          set.pages = v ?? [];
          break;
        case 'lineDecisions':
          set.lineDecisions = decisionesParaGuardar((v as DecisionLineaData[] | null) ?? []);
          break;
        case 'appliedTo':
          set.appliedTo = v ?? {};
          break;
        case 'supplierMatch':
          set.supplierMatch = v ?? 'unknown';
          break;
        case 'supplierDocNumber':
        case 'invoiceNumber':
          set[campo] = recortar(v as string | undefined);
          break;
        default:
          set[campo] = v;
      }
    }
    if (historial.length) {
      set.history = sql`${t.history} || ${JSON.stringify(historial)}::jsonb`;
    }
    if (Object.keys(set).length === 0) return;
    try {
      await this.pg.tenantTx((tx) => tx.update(t).set(set).where(and(eq(t.businessId, empresa), eq(t.id, id))));
    } catch (err) {
      // Aplicar dos veces la misma factura choca con el índice único parcial.
      if (esDuplicado(err)) throw errorDuplicado('invoice_scans.uniq_applied_invoice');
      throw err;
    }
  }

  async sumarLecturas(id: string, delta: number): Promise<number | undefined> {
    if (!esIdValido(id)) return undefined;
    const empresa = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .update(t)
        .set({ extractions: sql`coalesce(${t.extractions}, 0) + ${delta}` })
        .where(and(eq(t.businessId, empresa), eq(t.id, id)))
        .returning({ extractions: t.extractions }),
    );
    return f?.extractions ?? undefined;
  }

  async fijarLecturas(id: string, lecturas: number): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx.update(t).set({ extractions: lecturas }).where(and(eq(t.businessId, empresa), eq(t.id, id))),
    );
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(t).where(and(eq(t.businessId, empresa), eq(t.id, id))));
  }
}
