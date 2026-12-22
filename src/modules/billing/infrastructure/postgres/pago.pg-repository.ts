import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { nuevoId } from '../../../../shared/db/ids';
import { esDuplicado } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import type { PagoRepository } from '../../domain/repositories/pago.repository';
import type { NuevoPago, PagoData } from '../../domain/suscripcion';
import { pagosFacturacion as t } from './billing.schema';
import { aPlanoControl, errorDuplicado } from './comun';

const plano = (f: typeof t.$inferSelect): PagoData =>
  aPlanoControl<PagoData>(f, ['applyingAt', 'lastReconcileAt']);

/** Cobros sobre Postgres (`billing_payments`, plano de control). */
@Injectable()
export class PagoPgRepository implements PagoRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(datos: NuevoPago): Promise<PagoData> {
    try {
      const [f] = await this.pg.control((tx) =>
        tx
          .insert(t)
          .values({ id: nuevoId(), ...datos })
          .returning(),
      );
      return plano(f!);
    } catch (err) {
      // El índice único por referencia (idempotencia de los webhooks) = el E11000 de Mongo.
      if (esDuplicado(err)) throw errorDuplicado('billing_payments.reference');
      throw err;
    }
  }

  async buscarPorReferencia(reference: string): Promise<PagoData | null> {
    const [f] = await this.pg.control((tx) => tx.select().from(t).where(eq(t.reference, reference)).limit(1));
    return f ? plano(f) : null;
  }

  async buscarDeEmpresaPorReferencia(businessId: string, reference: string): Promise<PagoData | null> {
    const [f] = await this.pg.control((tx) =>
      tx
        .select()
        .from(t)
        .where(and(eq(t.businessId, businessId), eq(t.reference, reference)))
        .limit(1),
    );
    return f ? plano(f) : null;
  }

  async listarRecientesDeEmpresa(businessId: string, tope: number): Promise<PagoData[]> {
    const filas = await this.pg.control((tx) =>
      tx.select().from(t).where(eq(t.businessId, businessId)).orderBy(desc(t.createdAt), desc(t.seq)).limit(tope),
    );
    return filas.map(plano);
  }

  async fijarTransaccion(id: string, wompiTransactionId: string): Promise<void> {
    await this.pg.control((tx) => tx.update(t).set({ wompiTransactionId }).where(eq(t.id, id)));
  }

  async listarPendientesParaConciliar(antesDe: Date, tope: number): Promise<PagoData[]> {
    const filas = await this.pg.control((tx) =>
      tx
        .select()
        .from(t)
        .where(and(eq(t.status, 'pending'), isNotNull(t.wompiTransactionId), lte(t.createdAt, antesDe)))
        // Nunca conciliado = primero (en Mongo el nulo ordena antes; en Postgres hay que decirlo).
        .orderBy(sql`${t.lastReconcileAt} asc nulls first`, asc(t.createdAt), asc(t.seq))
        .limit(tope),
    );
    return filas.map(plano);
  }

  async marcarConciliado(id: string, cuando: Date): Promise<void> {
    await this.pg.control((tx) => tx.update(t).set({ lastReconcileAt: cuando }).where(eq(t.id, id)));
  }

  async listarAprobadosSinTerminar(version: number, caducadaAntes: Date, tope: number): Promise<PagoData[]> {
    const filas = await this.pg.control((tx) =>
      tx
        .select()
        .from(t)
        .where(
          and(
            eq(t.status, 'approved'),
            eq(t.applied, false),
            // Solo los que reservó este protocolo (uno del código anterior no dice qué efectos hizo).
            eq(t.applyVersion, version),
            or(isNull(t.applyingAt), lte(t.applyingAt, caducadaAntes)),
          ),
        )
        .orderBy(asc(t.updatedAt), asc(t.seq))
        .limit(tope),
    );
    return filas.map(plano);
  }

  async pasarDePendienteA(id: string, estado: string): Promise<boolean> {
    // Transición atómica desde `pending`: `update … where` con la condición como candado.
    const filas = await this.pg.control((tx) =>
      tx
        .update(t)
        .set({ status: estado })
        .where(and(eq(t.id, id), eq(t.status, 'pending'), eq(t.applied, false)))
        .returning({ id: t.id }),
    );
    return filas.length > 0;
  }

  async reservarAplicacion(
    id: string,
    ahora: Date,
    caducadaAntes: Date,
    version: number,
  ): Promise<PagoData | null> {
    const [f] = await this.pg.control((tx) =>
      tx
        .update(t)
        .set({ status: 'approved', applyingAt: ahora, applyVersion: version })
        .where(
          and(
            eq(t.id, id),
            eq(t.applied, false),
            or(isNull(t.applyingAt), lte(t.applyingAt, caducadaAntes)),
            // Un `approved` sin versión es del código anterior: no se toca.
            or(ne(t.status, 'approved'), eq(t.applyVersion, version)),
          ),
        )
        .returning(),
    );
    return f ? plano(f) : null;
  }

  async anotarEfecto(id: string, nombre: string): Promise<void> {
    // `$addToSet`: solo agrega si no está.
    await this.pg.control((tx) =>
      tx
        .update(t)
        .set({
          effectsDone: sql`case when ${nombre} = any(${t.effectsDone}) then ${t.effectsDone} else array_append(${t.effectsDone}, ${nombre}::text) end`,
        })
        .where(eq(t.id, id)),
    );
  }

  async soltarReserva(id: string, applyingAt: Date): Promise<void> {
    await this.pg.control((tx) =>
      tx
        .update(t)
        .set({ applyingAt: null })
        .where(and(eq(t.id, id), eq(t.applyingAt, applyingAt))),
    );
  }

  async cerrarAplicacion(id: string): Promise<void> {
    await this.pg.control((tx) => tx.update(t).set({ applied: true, applyingAt: null }).where(eq(t.id, id)));
  }
}
