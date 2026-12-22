import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  CambiosCuentaTesoreria,
  CuentaTesoreriaData,
  NuevaCuentaTesoreria,
} from '../../domain/finanzas';
import type { AccountAutoKey } from '../../domain/finance.constants';
import type { CuentaTesoreriaRepository } from '../../domain/repositories/cuenta-tesoreria.repository';
import { aPlanoPg, binario, condicionSedesOConsolidadas, limpiar } from './comun';
import { financeAccounts as A } from './finance.schema';

const NULOS = ['sedeId', 'lastReconciledDate', 'lastReconciledBalance', 'lastReconciledAt'];
const plano = (fila: typeof A.$inferSelect) => aPlanoPg<CuentaTesoreriaData>(fila, NULOS);

/** Cuentas de tesorería sobre Postgres (`app.finance_accounts`). */
@Injectable()
export class CuentaTesoreriaPgRepository implements CuentaTesoreriaRepository {
  constructor(private readonly pg: PostgresService) {}

  async listar(sedeIds: readonly string[] | null): Promise<CuentaTesoreriaData[]> {
    const empresa = empresaParaConsulta();
    // Las de sus sedes + las consolidadas (sin sede).
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(A)
        .where(and(eq(A.businessId, empresa), condicionSedesOConsolidadas(A.sedeId, sedeIds)))
        .orderBy(asc(binario(A.name)), asc(A.id)),
    );
    return filas.map(plano);
  }

  async listarActivasPorLlave(llave: AccountAutoKey): Promise<CuentaTesoreriaData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(A)
        .where(and(eq(A.businessId, empresa), eq(A.active, true), sql`${llave} = any(${A.autoMethods})`))
        .orderBy(asc(A.id)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<CuentaTesoreriaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(A).where(and(eq(A.businessId, empresa), eq(A.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async crear(nueva: NuevaCuentaTesoreria): Promise<CuentaTesoreriaData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(A)
        .values({
          ...limpiar(nueva),
          sedeId: nueva.sedeId ? nueva.sedeId : null,
          id: nuevoId(),
          businessId: empresa,
        } as typeof A.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: CambiosCuentaTesoreria): Promise<CuentaTesoreriaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(A.businessId, empresa), eq(A.id, id));
    const valores = limpiar(cambios) as Partial<typeof A.$inferInsert>;
    const fila = await this.pg.tenantTx(async (tx) =>
      Object.keys(valores).length === 0
        ? (await tx.select().from(A).where(donde))[0]
        : (await tx.update(A).set(valores).where(donde).returning())[0],
    );
    return fila ? plano(fila) : null;
  }
}
