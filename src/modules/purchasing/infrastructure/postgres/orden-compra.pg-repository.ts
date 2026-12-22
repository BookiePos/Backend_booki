import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  CambiosOrdenCompra,
  NuevaOrdenCompra,
  OrdenCompraData,
  RecepcionData,
  RenglonCompraData,
} from '../../domain/compras';
import type { PurchaseOrderStatus } from '../../domain/purchasing.constants';
import type { OrdenCompraRepository } from '../../domain/repositories/orden-compra.repository';
import { aPlanoPg, condicionSedes, limpiar } from '../../../finance/infrastructure/postgres/comun';
import { purchaseOrderLines as L, purchaseOrderReceipts as R, purchaseOrders as O } from './purchasing.schema';

type Fila = typeof O.$inferSelect;

/** Fila de renglón → el renglón del dominio (sin llaves ni campos vacíos). */
function aRenglon(f: typeof L.$inferSelect): RenglonCompraData {
  const { businessId: _b, id: _i, orderId: _o, lineIndex: _l, ...resto } = f;
  return Object.fromEntries(Object.entries(resto).filter(([, v]) => v != null)) as unknown as RenglonCompraData;
}

/** Fila de recepción → la recepción del dominio (`_id` es el de la recepción). */
function aRecepcion(f: typeof R.$inferSelect): RecepcionData {
  const r: RecepcionData = { _id: f.id, date: f.date, lines: f.lines, userEmail: f.userEmail };
  if (f.note != null) r.note = f.note;
  if (f.payableId != null) r.payableId = f.payableId;
  r.at = f.at;
  return r;
}

/** Órdenes de compra sobre Postgres (`purchase_orders` + hijas de renglones y recepciones). */
@Injectable()
export class OrdenCompraPgRepository implements OrdenCompraRepository {
  constructor(private readonly pg: PostgresService) {}

  nuevoIdRecepcion(): string {
    return nuevoId();
  }

  /** Órdenes con sus renglones y recepciones, en la misma `tx`. */
  private async armar(tx: TxPg, empresa: string, filas: Fila[]): Promise<OrdenCompraData[]> {
    if (filas.length === 0) return [];
    const ids = filas.map((f) => f.id);
    const renglones = await tx
      .select()
      .from(L)
      .where(and(eq(L.businessId, empresa), inArray(L.orderId, ids)))
      .orderBy(asc(L.lineIndex));
    const recepciones = await tx
      .select()
      .from(R)
      .where(and(eq(R.businessId, empresa), inArray(R.orderId, ids)))
      .orderBy(asc(R.seq));
    const lineasDe = new Map<string, RenglonCompraData[]>();
    for (const l of renglones) lineasDe.set(l.orderId, [...(lineasDe.get(l.orderId) ?? []), aRenglon(l)]);
    const recibosDe = new Map<string, RecepcionData[]>();
    for (const r of recepciones) recibosDe.set(r.orderId, [...(recibosDe.get(r.orderId) ?? []), aRecepcion(r)]);
    return filas.map((f) =>
      aPlanoPg<OrdenCompraData>({ ...f, lines: lineasDe.get(f.id) ?? [], receipts: recibosDe.get(f.id) ?? [] }),
    );
  }

  private async cargar(tx: TxPg, empresa: string, id: string): Promise<OrdenCompraData | null> {
    const filas = await tx.select().from(O).where(and(eq(O.businessId, empresa), eq(O.id, id)));
    return (await this.armar(tx, empresa, filas))[0] ?? null;
  }

  private insertarRenglones(tx: TxPg, empresa: string, orderId: string, lineas: RenglonCompraData[]) {
    if (lineas.length === 0) return Promise.resolve();
    return tx.insert(L).values(
      lineas.map((l, i) => ({
        ...limpiar(l),
        id: nuevoId(),
        businessId: empresa,
        orderId,
        lineIndex: i,
      })) as (typeof L.$inferInsert)[],
    );
  }

  async crear(nueva: NuevaOrdenCompra): Promise<OrdenCompraData> {
    const empresa = empresaParaConsulta();
    const { lines, ...resto } = nueva;
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .insert(O)
        .values({ ...limpiar(resto), id: nuevoId(), businessId: empresa } as typeof O.$inferInsert)
        .returning();
      await this.insertarRenglones(tx, empresa, fila!.id, lines);
      return (await this.armar(tx, empresa, [fila!]))[0]!;
    });
  }

  async listar(filtro: {
    sedeIds: readonly string[] | null;
    estado?: PurchaseOrderStatus;
  }): Promise<OrdenCompraData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(O)
        .where(
          and(
            eq(O.businessId, empresa),
            condicionSedes(O.sedeId, filtro.sedeIds),
            filtro.estado ? eq(O.status, filtro.estado) : undefined,
          ),
        )
        .orderBy(desc(O.createdAt), desc(O.seq));
      return this.armar(tx, empresa, filas);
    });
  }

  async buscarPorId(id: string): Promise<OrdenCompraData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx((tx) => this.cargar(tx, empresa, id));
  }

  async actualizar(id: string, cambios: CambiosOrdenCompra): Promise<OrdenCompraData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const { renglones, ...simples } = cambios;
    const set: Record<string, unknown> = limpiar(simples);
    if (renglones) {
      set.subtotal = renglones.subtotal;
      set.taxAmount = renglones.taxAmount;
      set.total = renglones.total;
    }
    return this.pg.tenantTx(async (tx) => {
      if (Object.keys(set).length > 0) {
        const [fila] = await tx
          .update(O)
          .set(set)
          .where(and(eq(O.businessId, empresa), eq(O.id, id)))
          .returning({ id: O.id });
        if (!fila) return null;
      }
      if (renglones) {
        if (!(await this.bloquearOrden(tx, empresa, id))) return null;
        await tx.delete(L).where(and(eq(L.businessId, empresa), eq(L.orderId, id)));
        await this.insertarRenglones(tx, empresa, id, renglones.lines);
      }
      return this.cargar(tx, empresa, id);
    });
  }

  async cambiarEstado(id: string, estado: PurchaseOrderStatus): Promise<OrdenCompraData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .update(O)
        .set({ status: estado })
        .where(and(eq(O.businessId, empresa), eq(O.id, id)))
        .returning({ id: O.id });
      return fila ? this.cargar(tx, empresa, id) : null;
    });
  }

  /**
   * Bloquea la orden ANTES que sus renglones. Todas las escrituras de la orden
   * toman los candados en ese mismo orden (orden → renglones); si la recepción
   * bloqueara el renglón primero y la edición la orden primero, se
   * interbloquearían (auditoría de operación).
   */
  private async bloquearOrden(tx: TxPg, empresa: string, id: string): Promise<boolean> {
    const [fila] = await tx
      .select({ id: O.id })
      .from(O)
      .where(and(eq(O.businessId, empresa), eq(O.id, id)))
      .for('update');
    return fila !== undefined;
  }

  async reservarAvance(
    id: string,
    lineIndex: number,
    qty: number,
    tope: number,
  ): Promise<OrdenCompraData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      // Candado: `update … where qty_received <= tope`. La condición es sobre la MISMA
      // fila que se actualiza, así que Postgres la reevalúa tras esperar el bloqueo de
      // una reserva concurrente: solo una de dos que no caben juntas casa.
      if (!(await this.bloquearOrden(tx, empresa, id))) return null;
      const [fila] = await tx
        .update(L)
        .set({ qtyReceived: sql`${L.qtyReceived} + ${qty}` })
        .where(
          and(eq(L.businessId, empresa), eq(L.orderId, id), eq(L.lineIndex, lineIndex), lte(L.qtyReceived, tope)),
        )
        .returning({ id: L.id });
      if (!fila) return null;
      await tx.update(O).set({ updatedAt: new Date() }).where(and(eq(O.businessId, empresa), eq(O.id, id)));
      return this.cargar(tx, empresa, id);
    });
  }

  async devolverAvance(id: string, lineIndex: number, qty: number): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx(async (tx) => {
      if (!(await this.bloquearOrden(tx, empresa, id))) return;
      const filas = await tx
        .update(L)
        .set({ qtyReceived: sql`${L.qtyReceived} - ${qty}` })
        .where(and(eq(L.businessId, empresa), eq(L.orderId, id), eq(L.lineIndex, lineIndex)))
        .returning({ id: L.id });
      if (filas.length > 0) {
        await tx.update(O).set({ updatedAt: new Date() }).where(and(eq(O.businessId, empresa), eq(O.id, id)));
      }
    });
  }

  async registrarRecepcion(id: string, recepcion: RecepcionData, estado: PurchaseOrderStatus): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx(async (tx) => {
      // El `update` de la orden toma su bloqueo y serializa recepciones concurrentes;
      // solo si la orden existe se agrega la recepción (el `updateOne` de Mongo era
      // un no-op sobre una orden inexistente). La lista nunca se reescribe: se agrega.
      const [fila] = await tx
        .update(O)
        .set({ status: estado })
        .where(and(eq(O.businessId, empresa), eq(O.id, id)))
        .returning({ id: O.id });
      if (!fila) return;
      const { _id, lines, at, ...resto } = recepcion;
      await tx.insert(R).values({
        ...limpiar(resto),
        id: _id,
        businessId: empresa,
        orderId: id,
        lines: lines.map((l) => limpiar(l)) as RecepcionData['lines'],
        at: at ?? new Date(),
      } as typeof R.$inferInsert);
    });
  }
}
