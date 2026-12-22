import { Injectable } from '@nestjs/common';
import { and, desc, eq, lte, sql } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { MetadatosImpuesto, NuevaTarifaImpuesto, TarifaImpuesto } from '../../domain/tax-rate';
import type { TarifaImpuestoRepository } from '../../domain/repositories/tarifa-impuesto.repository';
import { coreTaxRates } from './core-tax.schema';

type Fila = typeof coreTaxRates.$inferSelect;

/** Orden binario por código, como el índice de Mongo. */
const POR_CODIGO = sql`${coreTaxRates.code} collate "C"`;

function aTarifa(f: Fila): TarifaImpuesto {
  return {
    id: f.id,
    code: f.code,
    name: f.name,
    kind: f.kind,
    rate: f.rate,
    basis: f.basis ?? 'porcentaje',
    effectiveFrom: f.effectiveFrom,
    active: f.active,
    system: f.system,
    note: f.note ?? undefined,
    createdByEmail: f.createdByEmail ?? undefined,
  };
}

/** El `trim`/`uppercase` del esquema de Mongoose, y los valores por defecto. */
function aFila(t: NuevaTarifaImpuesto, businessId: string): typeof coreTaxRates.$inferInsert {
  return {
    id: nuevoId(),
    businessId,
    code: t.code.trim().toUpperCase(),
    name: t.name.trim(),
    kind: t.kind,
    rate: t.rate,
    basis: t.basis ?? 'porcentaje',
    effectiveFrom: t.effectiveFrom,
    active: t.active ?? true,
    system: t.system ?? false,
    note: t.note?.trim(),
    createdByEmail: t.createdByEmail?.trim(),
  };
}

/** Impuestos sobre Postgres (`app.core_tax_rates`). Mismas consultas que `TarifaImpuestoMongoRepository`. */
@Injectable()
export class TarifaImpuestoPgRepository implements TarifaImpuestoRepository {
  constructor(private readonly pg: PostgresService) {}

  async codigosDeSistema(): Promise<string[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .selectDistinct({ code: coreTaxRates.code })
        .from(coreTaxRates)
        .where(and(eq(coreTaxRates.businessId, empresa), eq(coreTaxRates.system, true))),
    );
    return filas.map((f) => f.code);
  }

  async insertarSemillas(filas: NuevaTarifaImpuesto[]): Promise<void> {
    if (filas.length === 0) return;
    const empresa = empresaParaConsulta();
    // Dos siembras a la vez: el choque con `code + effectiveFrom` se ignora.
    await this.pg.tenantTx((tx) =>
      tx
        .insert(coreTaxRates)
        .values(filas.map((f) => aFila(f, empresa)))
        .onConflictDoNothing(),
    );
  }

  async listar(): Promise<TarifaImpuesto[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(coreTaxRates)
        .where(eq(coreTaxRates.businessId, empresa))
        .orderBy(POR_CODIGO, desc(coreTaxRates.effectiveFrom)),
    );
    return filas.map(aTarifa);
  }

  async buscarVigente(code: string, hasta: string): Promise<TarifaImpuesto | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(coreTaxRates)
        .where(
          and(
            eq(coreTaxRates.businessId, empresa),
            eq(coreTaxRates.code, code),
            lte(coreTaxRates.effectiveFrom, hasta),
          ),
        )
        .orderBy(desc(coreTaxRates.effectiveFrom))
        .limit(1),
    );
    return fila ? aTarifa(fila) : null;
  }

  async existeCodigo(code: string): Promise<boolean> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: coreTaxRates.id })
        .from(coreTaxRates)
        .where(and(eq(coreTaxRates.businessId, empresa), eq(coreTaxRates.code, code)))
        .limit(1),
    );
    return filas.length > 0;
  }

  async existeVigencia(code: string, fecha: string): Promise<boolean> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: coreTaxRates.id })
        .from(coreTaxRates)
        .where(
          and(
            eq(coreTaxRates.businessId, empresa),
            eq(coreTaxRates.code, code),
            eq(coreTaxRates.effectiveFrom, fecha),
          ),
        )
        .limit(1),
    );
    return filas.length > 0;
  }

  async ultimaVersion(code: string): Promise<TarifaImpuesto | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(coreTaxRates)
        .where(and(eq(coreTaxRates.businessId, empresa), eq(coreTaxRates.code, code)))
        .orderBy(desc(coreTaxRates.effectiveFrom))
        .limit(1),
    );
    return fila ? aTarifa(fila) : null;
  }

  async crear(tarifa: NuevaTarifaImpuesto): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.insert(coreTaxRates).values(aFila(tarifa, empresa)));
  }

  async actualizarMetadatos(code: string, cambios: MetadatosImpuesto): Promise<number> {
    const empresa = empresaParaConsulta();
    const donde = and(eq(coreTaxRates.businessId, empresa), eq(coreTaxRates.code, code));
    const valores = {
      ...(cambios.name !== undefined ? { name: cambios.name.trim() } : {}),
      ...(cambios.active !== undefined ? { active: cambios.active } : {}),
    };
    return this.pg.tenantTx(async (tx) => {
      if (Object.keys(valores).length === 0) {
        // Nada que escribir: igual se informa cuántas vigencias tiene el código.
        const [fila] = await tx.select({ n: sql<number>`count(*)::int` }).from(coreTaxRates).where(donde);
        return fila?.n ?? 0;
      }
      const tocadas = await tx.update(coreTaxRates).set(valores).where(donde).returning({ id: coreTaxRates.id });
      return tocadas.length;
    });
  }
}
