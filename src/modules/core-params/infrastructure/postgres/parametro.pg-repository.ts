import { Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { NuevaVersionParametro, ParametroVersion } from '../../domain/parameter';
import type { ParametroRepository } from '../../domain/repositories/parametro.repository';
import { coreParameters } from './core-params.schema';

type Fila = typeof coreParameters.$inferSelect;

/** Orden binario por clave, como el índice de Mongo. */
const POR_CLAVE = sql`${coreParameters.key} collate "C"`;

function aVersion(f: Fila): ParametroVersion {
  return {
    id: f.id,
    key: f.key,
    label: f.label,
    group: f.group,
    valueType: f.valueType,
    value: f.value,
    sedeId: f.sedeId ?? null,
    unit: f.unit ?? undefined,
    effectiveFrom: f.effectiveFrom,
    note: f.note ?? undefined,
    system: f.system,
    createdByEmail: f.createdByEmail ?? undefined,
  };
}

function aFila(v: NuevaVersionParametro, businessId: string): typeof coreParameters.$inferInsert {
  return {
    id: nuevoId(),
    businessId,
    key: v.key.trim(),
    label: v.label.trim(),
    group: v.group,
    valueType: v.valueType,
    value: v.value,
    sedeId: v.sedeId?.trim() || null,
    unit: v.unit?.trim(),
    effectiveFrom: v.effectiveFrom,
    note: v.note?.trim(),
    system: v.system ?? false,
    createdByEmail: v.createdByEmail?.trim(),
  };
}

/** Parámetros sobre Postgres (`app.core_parameters`). Mismas consultas que `ParametroMongoRepository`. */
@Injectable()
export class ParametroPgRepository implements ParametroRepository {
  constructor(private readonly pg: PostgresService) {}

  /** No hay índice legado en Postgres: la tabla nace con la llave `key + sede + vigencia`. */
  async descartarIndiceLegado(): Promise<void> {
    return;
  }

  async clavesDeSistema(): Promise<string[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .selectDistinct({ key: coreParameters.key })
        .from(coreParameters)
        .where(and(eq(coreParameters.businessId, empresa), eq(coreParameters.system, true))),
    );
    return filas.map((f) => f.key);
  }

  async insertarSemillas(filas: NuevaVersionParametro[]): Promise<void> {
    if (filas.length === 0) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx.insert(coreParameters).values(filas.map((f) => aFila(f, empresa))),
    );
  }

  async listarGlobales(): Promise<ParametroVersion[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(coreParameters)
        .where(and(eq(coreParameters.businessId, empresa), isNull(coreParameters.sedeId)))
        .orderBy(POR_CLAVE, desc(coreParameters.effectiveFrom)),
    );
    return filas.map(aVersion);
  }

  async buscarVigente(key: string, hasta: string, sedeId: string | null): Promise<ParametroVersion | null> {
    const empresa = empresaParaConsulta();
    const ambito: SQL = sedeId === null ? isNull(coreParameters.sedeId) : eq(coreParameters.sedeId, sedeId);
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(coreParameters)
        .where(
          and(
            eq(coreParameters.businessId, empresa),
            eq(coreParameters.key, key),
            lte(coreParameters.effectiveFrom, hasta),
            ambito,
          ),
        )
        .orderBy(desc(coreParameters.effectiveFrom))
        .limit(1),
    );
    return fila ? aVersion(fila) : null;
  }

  async existeClave(key: string): Promise<boolean> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: coreParameters.id })
        .from(coreParameters)
        .where(and(eq(coreParameters.businessId, empresa), eq(coreParameters.key, key)))
        .limit(1),
    );
    return filas.length > 0;
  }

  async existeVigencia(key: string, fecha: string): Promise<boolean> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: coreParameters.id })
        .from(coreParameters)
        .where(
          and(
            eq(coreParameters.businessId, empresa),
            eq(coreParameters.key, key),
            eq(coreParameters.effectiveFrom, fecha),
          ),
        )
        .limit(1),
    );
    return filas.length > 0;
  }

  async ultimaVersion(key: string): Promise<ParametroVersion | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(coreParameters)
        .where(and(eq(coreParameters.businessId, empresa), eq(coreParameters.key, key)))
        .orderBy(desc(coreParameters.effectiveFrom))
        .limit(1),
    );
    return fila ? aVersion(fila) : null;
  }

  async crear(version: NuevaVersionParametro): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.insert(coreParameters).values(aFila(version, empresa)));
  }
}
