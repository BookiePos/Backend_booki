import { Injectable } from '@nestjs/common';
import { and, eq, isNull, lte, type SQL } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import type { SuscripcionRepository } from '../../domain/repositories/suscripcion.repository';
import type { AltaSuscripcion, CambiosSuscripcion, SuscripcionData } from '../../domain/suscripcion';
import { suscripciones as t } from './billing.schema';
import { aPlanoControl } from './comun';

const plano = (f: typeof t.$inferSelect): SuscripcionData => aPlanoControl<SuscripcionData>(f);

/** Suscripciones sobre Postgres (`subscriptions`, plano de control). */
@Injectable()
export class SuscripcionPgRepository implements SuscripcionRepository {
  constructor(private readonly pg: PostgresService) {}

  async buscarPorEmpresa(businessId: string): Promise<SuscripcionData | null> {
    const [f] = await this.pg.control((tx) => tx.select().from(t).where(eq(t.businessId, businessId)).limit(1));
    return f ? plano(f) : null;
  }

  async guardarAlta(businessId: string, alta: AltaSuscripcion): Promise<SuscripcionData> {
    // Upsert por empresa: solo reescribe lo que fija el alta (el resto de campos
    // de una suscripción previa, p. ej. `canceledAt`, queda como estaba, como el `$set` de Mongo).
    const [f] = await this.pg.control((tx) =>
      tx
        .insert(t)
        .values({ id: nuevoId(), businessId, ...alta })
        .onConflictDoUpdate({ target: t.businessId, set: { ...alta, updatedAt: new Date() } })
        .returning(),
    );
    return plano(f!);
  }

  async actualizar(id: string, cambios: CambiosSuscripcion): Promise<void> {
    const set: Record<string, unknown> = {};
    for (const [campo, valor] of Object.entries(cambios)) {
      if (valor === undefined) continue;
      set[campo] = valor; // `null` = `$unset` de Mongo: la columna queda nula y no sale en el objeto
    }
    if (Object.keys(set).length === 0) return;
    await this.pg.control((tx) => tx.update(t).set(set).where(eq(t.id, id)));
  }

  async apuntarATarjeta(businessId: string, paymentSourceId: number, customerEmail: string): Promise<void> {
    await this.pg.control((tx) => tx.update(t).set({ paymentSourceId, customerEmail }).where(eq(t.businessId, businessId)));
  }

  async listarPorCobrar(ahora: Date): Promise<SuscripcionData[]> {
    const filas = await this.pg.control((tx) =>
      tx.select().from(t).where(and(eq(t.status, 'active'), lte(t.nextChargeAt, ahora))).orderBy(t.id),
    );
    return filas.map(plano);
  }

  async listarEnMora(): Promise<SuscripcionData[]> {
    const filas = await this.pg.control((tx) => tx.select().from(t).where(eq(t.status, 'past_due')).orderBy(t.id));
    return filas.map(plano);
  }

  async listarCanceladasSinRetirar(ahora: Date): Promise<SuscripcionData[]> {
    const filas = await this.pg.control((tx) =>
      tx
        .select()
        .from(t)
        .where(and(eq(t.status, 'canceled'), isNull(t.accessEndedAt), lte(t.currentPeriodEnd, ahora)))
        .orderBy(t.id),
    );
    return filas.map(plano);
  }

  async reservarIntentoDeCobro(
    sub: Pick<SuscripcionData, 'id' | 'status' | 'lastChargeAttemptAt'>,
    intento: Date,
    cobro?: { ahora: Date; proximoCobro: Date },
  ): Promise<boolean> {
    // Candado: el valor leído de `lastChargeAttemptAt` (nulo o ausente = `is not distinct from null`).
    const condiciones: SQL[] = [
      eq(t.id, sub.id),
      eq(t.status, sub.status),
      sub.lastChargeAttemptAt ? eq(t.lastChargeAttemptAt, sub.lastChargeAttemptAt) : isNull(t.lastChargeAttemptAt),
    ];
    const set: { lastChargeAttemptAt: Date; nextChargeAt?: Date } = { lastChargeAttemptAt: intento };
    if (cobro) {
      condiciones.push(lte(t.nextChargeAt, cobro.ahora));
      set.nextChargeAt = cobro.proximoCobro;
    }
    const filas = await this.pg.control((tx) =>
      tx.update(t).set(set).where(and(...condiciones)).returning({ id: t.id }),
    );
    return filas.length === 1;
  }
}

