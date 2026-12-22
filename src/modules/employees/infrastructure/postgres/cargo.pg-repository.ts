import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, binario, conDuplicado, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import { CargoDuplicadoError, type CambiosCargo, type CargoData, type NuevoCargo } from '../../domain/empleado';
import type { CargoRepository } from '../../domain/repositories/cargo.repository';
import { positions as P } from './employees.schema';

const plano = (fila: typeof P.$inferSelect) => aPlanoPg<CargoData>(fila);

/** Cargos sobre Postgres (`app.positions`). El índice único es (empresa, nombre). */
@Injectable()
export class CargoPgRepository implements CargoRepository {
  constructor(private readonly pg: PostgresService) {}

  async listar(incluirInactivos: boolean): Promise<CargoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(P)
        .where(and(eq(P.businessId, empresa), incluirInactivos ? undefined : eq(P.active, true)))
        .orderBy(asc(binario(P.name)), asc(P.id)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<CargoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(P).where(and(eq(P.businessId, empresa), eq(P.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async crear(nuevo: NuevoCargo): Promise<CargoData> {
    const empresa = empresaParaConsulta();
    const [fila] = await conDuplicado(
      () =>
        this.pg.tenantTx((tx) =>
          tx
            .insert(P)
            .values({ ...limpiar(nuevo), id: nuevoId(), businessId: empresa } as typeof P.$inferInsert)
            .returning(),
        ),
      () => new CargoDuplicadoError(),
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: CambiosCargo): Promise<CargoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(P.businessId, empresa), eq(P.id, id));
    // `null` quita el campo; `undefined` no lo toca (limpiar descarta los undefined).
    const valores = limpiar(cambios) as Partial<typeof P.$inferInsert>;
    const fila = await conDuplicado(
      () =>
        this.pg.tenantTx(async (tx) =>
          Object.keys(valores).length === 0
            ? (await tx.select().from(P).where(donde))[0]
            : (await tx.update(P).set(valores).where(donde).returning())[0],
        ),
      () => new CargoDuplicadoError(),
    );
    return fila ? plano(fila) : null;
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(P).where(and(eq(P.businessId, empresa), eq(P.id, id))));
  }
}
