import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, binario, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { ZonaDomicilioRepository } from '../../domain/repositories/zona-domicilio.repository';
import type { CambiosZonaDomicilio, NuevaZonaDomicilio, ZonaDomicilioData } from '../../domain/zona-domicilio';
import { deliveryZones as Z } from './delivery.schema';

const plano = (fila: typeof Z.$inferSelect) => aPlanoPg<ZonaDomicilioData>(fila);

/** Zonas de domicilio sobre Postgres (`app.delivery_zones`). */
@Injectable()
export class ZonaDomicilioPgRepository implements ZonaDomicilioRepository {
  constructor(private readonly pg: PostgresService) {}

  async listarDeSede(sedeId: string, soloActivas: boolean): Promise<ZonaDomicilioData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(Z)
        .where(and(eq(Z.businessId, empresa), eq(Z.sedeId, sedeId), soloActivas ? eq(Z.active, true) : undefined))
        .orderBy(asc(Z.fee), asc(binario(Z.name)), asc(Z.seq)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<ZonaDomicilioData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) => tx.select().from(Z).where(and(eq(Z.businessId, empresa), eq(Z.id, id))));
    return fila ? plano(fila) : null;
  }

  async crear(nueva: NuevaZonaDomicilio): Promise<ZonaDomicilioData> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .insert(Z)
        .values({ ...limpiar(nueva), id: nuevoId(), businessId: empresa } as typeof Z.$inferInsert)
        .returning(),
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: CambiosZonaDomicilio): Promise<ZonaDomicilioData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(Z.businessId, empresa), eq(Z.id, id));
    const { name, fee, active } = cambios;
    const valores = limpiar({ name, fee, active }) as Partial<typeof Z.$inferInsert>;
    const fila = await this.pg.tenantTx(async (tx) =>
      Object.keys(valores).length === 0
        ? (await tx.select().from(Z).where(donde))[0]
        : (await tx.update(Z).set(valores).where(donde).returning())[0],
    );
    return fila ? plano(fila) : null;
  }
}
