import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { TableStatus } from '../../domain/restaurant.constants';
import type { CambiosMesa, MesaData, NuevaMesa } from '../../domain/restaurante';
import type { MesaRepository } from '../../domain/repositories/mesa.repository';
import { aPlanoPg, binario, condicionSedes, limpiar } from '../../../finance/infrastructure/postgres/comun';
import { restaurantTables as M } from './restaurant.schema';

/** `currentOrderId` tiene `default: null` en Mongo: sale `null`, no ausente. */
const plano = (fila: typeof M.$inferSelect): MesaData => aPlanoPg<MesaData>(fila, ['currentOrderId']);

/** Mesas sobre Postgres (`restaurant_tables`). */
@Injectable()
export class MesaPgRepository implements MesaRepository {
  constructor(private readonly pg: PostgresService) {}

  async listar(sedeIds: readonly string[] | null): Promise<MesaData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(M)
        .where(and(eq(M.businessId, empresa), condicionSedes(M.sedeId, sedeIds)))
        // Orden binario (el de Mongo), no el de la intercalación de la base.
        .orderBy(asc(binario(M.zone)), asc(binario(M.name)), asc(M.id)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<MesaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) => tx.select().from(M).where(and(eq(M.businessId, empresa), eq(M.id, id))));
    return fila ? plano(fila) : null;
  }

  async crear(nueva: NuevaMesa): Promise<MesaData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(M)
        .values({ ...limpiar(nueva), id: nuevoId(), businessId: empresa } as typeof M.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: CambiosMesa): Promise<MesaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const set = limpiar(cambios);
    return this.pg.tenantTx(async (tx) => {
      if (Object.keys(set).length === 0) {
        const [f] = await tx.select().from(M).where(and(eq(M.businessId, empresa), eq(M.id, id)));
        return f ? plano(f) : null;
      }
      const [fila] = await tx
        .update(M)
        .set(set)
        .where(and(eq(M.businessId, empresa), eq(M.id, id)))
        .returning();
      return fila ? plano(fila) : null;
    });
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(M).where(and(eq(M.businessId, empresa), eq(M.id, id))));
  }

  /** Sin candado: Mongo tampoco condicionaba (`updateOne` por `_id`); el servicio decide si la mesa está libre. */
  async ocupar(id: string, comandaId: string): Promise<void> {
    await this.fijar(id, { status: 'occupied', currentOrderId: comandaId });
  }

  async cambiarEstado(id: string, estado: TableStatus): Promise<void> {
    await this.fijar(id, { status: estado });
  }

  async liberar(id: string): Promise<void> {
    await this.fijar(id, { status: 'free', currentOrderId: null });
  }

  private async fijar(id: string, set: Partial<typeof M.$inferInsert>): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(M)
        .set(set)
        .where(and(eq(M.businessId, empresa), eq(M.id, id))),
    );
  }
}
