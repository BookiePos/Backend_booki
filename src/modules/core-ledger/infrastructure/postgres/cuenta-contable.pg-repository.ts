import { Injectable } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { CuentaContable, CuentaSemilla, NuevaCuentaContable } from '../../domain/asiento';
import type { CuentaContableRepository } from '../../domain/repositories/cuenta-contable.repository';
import { ledgerAccounts as C } from './core-ledger.schema';

function aCuenta(f: typeof C.$inferSelect): CuentaContable {
  const { businessId: _b, ...resto } = f;
  return { ...resto, id: f.id, _id: f.id } as unknown as CuentaContable;
}

/** Plan de cuentas sobre Postgres (`app.ledger_accounts`, código único por empresa). */
@Injectable()
export class CuentaContablePgRepository implements CuentaContableRepository {
  constructor(private readonly pg: PostgresService) {}

  /**
   * Inserta solo lo que falta (`on conflict do nothing` sobre el código) y nunca
   * pisa una cuenta existente (nombre, tipo ni estado).
   */
  async asegurarPlanBase(plan: readonly CuentaSemilla[]): Promise<void> {
    if (plan.length === 0) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .insert(C)
        .values(
          plan.map((a) => ({
            id: nuevoId(),
            businessId: empresa,
            code: a.code.trim(),
            name: a.name.trim(),
            type: a.type,
            system: true,
            active: true,
          })),
        )
        .onConflictDoNothing({ target: [C.businessId, C.code] }),
    );
  }

  async listar(): Promise<CuentaContable[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(C)
        .where(eq(C.businessId, empresa))
        // Orden binario por código, como el índice de Mongo.
        .orderBy(sql`${C.code} collate "C"`),
    );
    return filas.map(aCuenta);
  }

  async buscarPorCodigos(codigos: readonly string[]): Promise<CuentaContable[]> {
    if (codigos.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(C)
        .where(and(eq(C.businessId, empresa), inArray(C.code, [...codigos]))),
    );
    return filas.map(aCuenta);
  }

  async existe(codigo: string): Promise<boolean> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: C.id })
        .from(C)
        .where(and(eq(C.businessId, empresa), eq(C.code, codigo)))
        .limit(1),
    );
    return filas.length > 0;
  }

  async crear(cuenta: NuevaCuentaContable): Promise<CuentaContable> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(C)
        .values({
          id: nuevoId(),
          businessId: empresa,
          code: cuenta.code.trim(),
          name: cuenta.name.trim(),
          type: cuenta.type,
          system: cuenta.system,
          active: cuenta.active,
        })
        .returning(),
    );
    return aCuenta(fila!);
  }
}
