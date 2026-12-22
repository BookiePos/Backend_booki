import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { CambiosComanda, ComandaData, ItemComandaData, NuevaComanda, NuevoItemComanda } from '../../domain/restaurante';
import type { ComandaRepository } from '../../domain/repositories/comanda.repository';
import type { TotalesComanda } from '../../domain/totales-comanda';
import { aPlanoPg, condicionSedes, limpiar } from '../../../finance/infrastructure/postgres/comun';
import { restaurantOrderItems as I, restaurantOrders as C } from './restaurant.schema';

type Fila = typeof C.$inferSelect;

/** Fila de ítem → el ítem del dominio (`_id` es el del subdocumento). */
function aItem(f: typeof I.$inferSelect): ItemComandaData {
  const item: Record<string, unknown> = { _id: f.id };
  for (const k of ['productId', 'name', 'qty', 'unitPrice', 'note', 'station', 'sentToKitchen'] as const) {
    if (f[k] != null) item[k] = f[k];
  }
  return item as unknown as ItemComandaData;
}

const totales = (t: TotalesComanda) => ({ subtotal: t.subtotal, incAmount: t.incAmount, tipAmount: t.tipAmount, total: t.total });

/** Comandas sobre Postgres (`restaurant_orders` + hija `restaurant_order_items`). */
@Injectable()
export class ComandaPgRepository implements ComandaRepository {
  constructor(private readonly pg: PostgresService) {}

  /** Comandas con sus ítems (en el orden en que entraron). Misma `tx`. */
  private async armar(tx: TxPg, empresa: string, filas: Fila[]): Promise<ComandaData[]> {
    if (filas.length === 0) return [];
    const items = await tx
      .select()
      .from(I)
      .where(and(eq(I.businessId, empresa), inArray(I.orderId, filas.map((f) => f.id))))
      .orderBy(asc(I.seq));
    const porComanda = new Map<string, ItemComandaData[]>();
    for (const it of items) porComanda.set(it.orderId, [...(porComanda.get(it.orderId) ?? []), aItem(it)]);
    return filas.map((f) => aPlanoPg<ComandaData>({ ...f, items: porComanda.get(f.id) ?? [] }));
  }

  private async cargar(tx: TxPg, empresa: string, id: string): Promise<ComandaData | null> {
    const filas = await tx.select().from(C).where(and(eq(C.businessId, empresa), eq(C.id, id)));
    return (await this.armar(tx, empresa, filas))[0] ?? null;
  }

  async crear(nueva: NuevaComanda): Promise<ComandaData> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .insert(C)
        .values({ ...limpiar(nueva), id: nuevoId(), businessId: empresa } as typeof C.$inferInsert)
        .returning();
      return (await this.armar(tx, empresa, [fila!]))[0]!;
    });
  }

  async listar(filtro: { sedeIds: readonly string[] | null; estado?: string }): Promise<ComandaData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(C)
        .where(
          and(
            eq(C.businessId, empresa),
            condicionSedes(C.sedeId, filtro.sedeIds),
            filtro.estado ? eq(C.status, filtro.estado as Fila['status']) : undefined,
          ),
        )
        .orderBy(desc(C.createdAt), desc(C.seq));
      return this.armar(tx, empresa, filas);
    });
  }

  async buscarPorId(id: string): Promise<ComandaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx((tx) => this.cargar(tx, empresa, id));
  }

  async agregarItems(id: string, nuevos: NuevoItemComanda[], t: TotalesComanda): Promise<ComandaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      // El `update` del padre toma su bloqueo (serializa agregados concurrentes) y dice si existe.
      const [fila] = await tx
        .update(C)
        .set(totales(t))
        .where(and(eq(C.businessId, empresa), eq(C.id, id)))
        .returning({ id: C.id });
      if (!fila) return null;
      if (nuevos.length > 0) {
        await tx.insert(I).values(
          nuevos.map((it) => ({ ...limpiar(it), id: nuevoId(), businessId: empresa, orderId: id })) as (typeof I.$inferInsert)[],
        );
      }
      return this.cargar(tx, empresa, id);
    });
  }

  async quitarItem(id: string, itemId: string, t: TotalesComanda): Promise<ComandaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .update(C)
        .set(totales(t))
        .where(and(eq(C.businessId, empresa), eq(C.id, id)))
        .returning({ id: C.id });
      if (!fila) return null;
      // Un `itemId` que no existe no es error: Mongo solo fijaba los totales.
      await tx.delete(I).where(and(eq(I.businessId, empresa), eq(I.orderId, id), eq(I.id, itemId)));
      return this.cargar(tx, empresa, id);
    });
  }

  async enviarACocina(id: string, enviadaEn: Date): Promise<ComandaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .update(C)
        .set({ status: 'sent', sentAt: enviadaEn })
        .where(and(eq(C.businessId, empresa), eq(C.id, id)))
        .returning({ id: C.id });
      if (!fila) return null;
      await tx.update(I).set({ sentToKitchen: true }).where(and(eq(I.businessId, empresa), eq(I.orderId, id)));
      return this.cargar(tx, empresa, id);
    });
  }

  async actualizar(id: string, cambios: CambiosComanda): Promise<ComandaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const { totales: t, posOrderId, ...resto } = cambios;
    const set: Record<string, unknown> = limpiar(resto);
    if (t) Object.assign(set, totales(t));
    // `null` quita la cuenta POS (Mongo: `set('posOrderId', undefined)`); `undefined` no la toca.
    if (posOrderId !== undefined) set.posOrderId = posOrderId;
    return this.pg.tenantTx(async (tx) => {
      if (Object.keys(set).length > 0) {
        const [fila] = await tx
          .update(C)
          .set(set)
          .where(and(eq(C.businessId, empresa), eq(C.id, id)))
          .returning({ id: C.id });
        if (!fila) return null;
      }
      return this.cargar(tx, empresa, id);
    });
  }
}
