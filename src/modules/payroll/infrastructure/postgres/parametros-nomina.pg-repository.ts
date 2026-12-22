import { Injectable } from '@nestjs/common';
import { and, asc, eq, getTableColumns } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { ParametrosNominaData } from '../../domain/nomina';
import type { PayrollSettingsData } from '../../domain/payroll.constants';
import type { ParametrosNominaRepository } from '../../domain/repositories/parametros-nomina.repository';
import { payrollSettings as P } from './payroll.schema';

const plano = (fila: typeof P.$inferSelect) => aPlanoPg<ParametrosNominaData>(fila);
const COLUMNAS = getTableColumns(P);
/** Lo que el expediente guarda: las columnas de datos (Mongoose, en modo estricto, descartaba el resto: p. ej. `recargoDominicalPactado`). */
const esDato = (k: string) => k in COLUMNAS && !['id', 'businessId', 'createdAt', 'updatedAt'].includes(k);

/** Parámetros de nómina sobre Postgres (`app.payroll_settings`, una fila por empresa). */
@Injectable()
export class ParametrosNominaPgRepository implements ParametrosNominaRepository {
  constructor(private readonly pg: PostgresService) {}

  async obtener(): Promise<ParametrosNominaData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(P).where(eq(P.businessId, empresa)).orderBy(asc(P.createdAt), asc(P.id)).limit(1),
    );
    return fila ? plano(fila) : null;
  }

  async crear(datos: PayrollSettingsData): Promise<ParametrosNominaData> {
    const empresa = empresaParaConsulta();
    const valores = Object.fromEntries(Object.entries(limpiar(datos)).filter(([k]) => esDato(k)));
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(P)
        .values({ ...valores, id: nuevoId(), businessId: empresa } as typeof P.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: Partial<PayrollSettingsData>): Promise<ParametrosNominaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(P.businessId, empresa), eq(P.id, id));
    // Como `doc.set(campo, valor)`: `undefined` quita el campo (solo posible en los opcionales).
    const valores: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(cambios)) {
      if (!esDato(k)) continue;
      if (v === undefined) {
        if (!COLUMNAS[k as keyof typeof COLUMNAS]!.notNull) valores[k] = null;
      } else valores[k] = v;
    }
    const fila = await this.pg.tenantTx(async (tx) =>
      Object.keys(valores).length === 0
        ? (await tx.select().from(P).where(donde))[0]
        : (await tx.update(P).set(valores).where(donde).returning())[0],
    );
    return fila ? plano(fila) : null;
  }
}
