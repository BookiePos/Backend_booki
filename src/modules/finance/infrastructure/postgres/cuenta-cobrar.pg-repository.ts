import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  AbonoCondicionado,
  AbonoData,
  AjusteCartera,
  CuentaCobrarData,
  CuentaViva,
  NuevaCuentaCobrar,
} from '../../domain/finanzas';
import type { ReceivableStatus } from '../../domain/finance.constants';
import type { CuentaCobrarRepository } from '../../domain/repositories/cuenta-cobrar.repository';
import { aPlanoPg, binario, condicionSedes, limpiar } from './comun';
import {
  financeReceivableAdjustments as AJ,
  financeReceivablePayments as RP,
  financeReceivables as R,
} from './finance.schema';

type Fila = typeof R.$inferSelect;
const NULOS = ['saleId'];

const aAbono = (f: typeof RP.$inferSelect): AbonoData => {
  const abono: AbonoData = { date: f.date, amount: f.amount, userEmail: f.userEmail };
  if (f.method != null) abono.method = f.method;
  if (f.note != null) abono.note = f.note;
  return abono;
};

const aAjuste = (f: typeof AJ.$inferSelect): AjusteCartera => ({
  date: f.date,
  amount: f.amount,
  returnId: f.returnId,
  motivo: f.motivo,
  userEmail: f.userEmail,
});

/**
 * Cuentas por cobrar sobre Postgres (`app.finance_receivables` + hijas
 * `finance_receivable_payments` y `finance_receivable_adjustments`).
 */
@Injectable()
export class CuentaCobrarPgRepository implements CuentaCobrarRepository {
  constructor(private readonly pg: PostgresService) {}

  /** Cuentas con sus abonos y descuentos (en el orden en que entraron). Misma `tx`. */
  private async armar(tx: TxPg, empresa: string, filas: Fila[]): Promise<CuentaCobrarData[]> {
    if (filas.length === 0) return [];
    const ids = filas.map((f) => f.id);
    const abonos = await tx
      .select()
      .from(RP)
      .where(and(eq(RP.businessId, empresa), inArray(RP.receivableId, ids)))
      .orderBy(asc(RP.seq));
    const ajustes = await tx
      .select()
      .from(AJ)
      .where(and(eq(AJ.businessId, empresa), inArray(AJ.receivableId, ids)))
      .orderBy(asc(AJ.seq));
    const pagos = new Map<string, AbonoData[]>();
    for (const a of abonos) pagos.set(a.receivableId, [...(pagos.get(a.receivableId) ?? []), aAbono(a)]);
    const descuentos = new Map<string, AjusteCartera[]>();
    for (const a of ajustes) descuentos.set(a.receivableId, [...(descuentos.get(a.receivableId) ?? []), aAjuste(a)]);
    return filas.map((f) =>
      aPlanoPg<CuentaCobrarData>(
        { ...f, payments: pagos.get(f.id) ?? [], ajustes: descuentos.get(f.id) ?? [] },
        NULOS,
      ),
    );
  }

  private async cuentas(donde: SQL | undefined, orden: SQL[]): Promise<CuentaCobrarData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(R)
        .where(and(eq(R.businessId, empresa), donde))
        .orderBy(...orden, asc(R.id));
      return this.armar(tx, empresa, filas);
    });
  }

  async listar(filtro: {
    sedeIds?: readonly string[] | null;
    estado?: ReceivableStatus;
  }): Promise<CuentaCobrarData[]> {
    return this.cuentas(
      and(condicionSedes(R.sedeId, filtro.sedeIds), filtro.estado ? eq(R.status, filtro.estado) : undefined),
      [binario(R.dueDate)],
    );
  }

  async buscarPorId(id: string): Promise<CuentaCobrarData | null> {
    if (!esIdValido(id)) return null;
    return (await this.cuentas(eq(R.id, id), []))[0] ?? null;
  }

  async crear(nueva: NuevaCuentaCobrar): Promise<CuentaCobrarData> {
    const empresa = empresaParaConsulta();
    const { payments, ajustes, ...resto } = nueva;
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .insert(R)
        .values({
          ...limpiar(resto, ['createdByEmail']),
          saleId: nueva.saleId ? nueva.saleId : null,
          id: nuevoId(),
          businessId: empresa,
        } as typeof R.$inferInsert)
        .returning();
      if (payments?.length) {
        await tx.insert(RP).values(
          payments.map((a) => ({
            ...limpiar(a, ['userEmail']),
            id: nuevoId(),
            businessId: empresa,
            receivableId: fila!.id,
            createdAt: new Date(),
          })) as (typeof RP.$inferInsert)[],
        );
      }
      if (ajustes?.length) {
        await tx.insert(AJ).values(
          ajustes.map((a) => ({
            ...a,
            id: nuevoId(),
            businessId: empresa,
            receivableId: fila!.id,
            createdAt: new Date(),
          })),
        );
      }
      return (await this.armar(tx, empresa, [fila!]))[0]!;
    });
  }

  async abonar(id: string, condicion: AbonoCondicionado): Promise<CuentaCobrarData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const { abono } = condicion;
    return this.pg.tenantTx(async (tx) => {
      // Update atómico condicionado a lo que se leyó: ni resucita la CxC anulada
      // ni pisa un abono concurrente (si no casa, no devuelve filas).
      const [fila] = await tx
        .update(R)
        .set({ paidAmount: sql`${R.paidAmount} + ${abono.amount}`, status: condicion.estado as ReceivableStatus })
        .where(
          and(
            eq(R.businessId, empresa),
            eq(R.id, id),
            ne(R.status, 'void'),
            eq(R.paidAmount, condicion.paidAmountLeido),
          ),
        )
        .returning();
      if (!fila) return null;
      await tx.insert(RP).values({
        ...limpiar(abono, ['userEmail']),
        id: nuevoId(),
        businessId: empresa,
        receivableId: id,
        createdAt: new Date(),
      } as typeof RP.$inferInsert);
      return (await this.armar(tx, empresa, [fila]))[0]!;
    });
  }

  async buscarDeVenta(ventaId: string): Promise<CuentaCobrarData | null> {
    if (!esIdValido(ventaId)) return null;
    return (await this.cuentas(eq(R.saleId, ventaId), []))[0] ?? null;
  }

  async buscarNoAnuladaDeVenta(ventaId: string): Promise<CuentaCobrarData | null> {
    if (!esIdValido(ventaId)) return null;
    return (await this.cuentas(and(eq(R.saleId, ventaId), ne(R.status, 'void')), []))[0] ?? null;
  }

  async anularSiSinAbonos(ventaId: string): Promise<boolean> {
    if (!esIdValido(ventaId)) return false;
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .update(R)
        .set({ status: 'void' })
        .where(
          and(
            eq(R.businessId, empresa),
            // Una sola cuenta (como el `findOneAndUpdate` de Mongo) y solo si sigue abierta y sin abonos.
            eq(
              R.id,
              sql`(select id from ${R} where business_id = ${empresa} and sale_id = ${ventaId} and status = 'open' and paid_amount = 0 order by id limit 1)`,
            ),
            eq(R.status, 'open'),
            eq(R.paidAmount, 0),
          ),
        )
        .returning({ id: R.id }),
    );
    return filas.length > 0;
  }

  async reabrirAnulada(ventaId: string): Promise<void> {
    if (!esIdValido(ventaId)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(R)
        .set({ status: 'open' })
        .where(
          and(
            eq(R.businessId, empresa),
            eq(
              R.id,
              sql`(select id from ${R} where business_id = ${empresa} and sale_id = ${ventaId} and status = 'void' and paid_amount = 0 order by id limit 1)`,
            ),
            eq(R.status, 'void'),
            eq(R.paidAmount, 0),
          ),
        ),
    );
  }

  async listarAbiertasDeCliente(clienteId: string): Promise<CuentaCobrarData[]> {
    if (!esIdValido(clienteId)) return [];
    return this.cuentas(and(eq(R.customerId, clienteId), inArray(R.status, ['open', 'partial'])), [
      binario(R.dueDate),
      binario(R.issueDate),
    ]);
  }

  async listarConAjuste(returnId: string, clienteId?: string): Promise<CuentaCobrarData[]> {
    if (clienteId !== undefined && !esIdValido(clienteId)) return [];
    const empresa = empresaParaConsulta();
    return this.cuentas(
      and(
        sql`exists (select 1 from ${AJ} where ${AJ.businessId} = ${empresa} and ${AJ.receivableId} = ${R.id} and ${AJ.returnId} = ${returnId})`,
        clienteId ? eq(R.customerId, clienteId) : undefined,
      ),
      [],
    );
  }

  async descontar(
    cuenta: Pick<CuentaCobrarData, 'id' | 'amount' | 'paidAmount'>,
    ajuste: AjusteCartera,
    estado: ReceivableStatus,
  ): Promise<CuentaCobrarData | null> {
    if (!esIdValido(cuenta.id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      // Condicionado a lo leído (monto, abonado, no anulada): un abono que entre a la vez no se pisa.
      const [fila] = await tx
        .update(R)
        .set({ amount: sql`${R.amount} - ${ajuste.amount}`, status: estado })
        .where(
          and(
            eq(R.businessId, empresa),
            eq(R.id, cuenta.id),
            eq(R.amount, cuenta.amount),
            eq(R.paidAmount, cuenta.paidAmount),
            ne(R.status, 'void'),
          ),
        )
        .returning();
      if (!fila) return null;
      await tx.insert(AJ).values({
        ...ajuste,
        id: nuevoId(),
        businessId: empresa,
        receivableId: cuenta.id,
        createdAt: new Date(),
      });
      return (await this.armar(tx, empresa, [fila]))[0]!;
    });
  }

  async revertirAjuste(
    donde: { cuentaId: string } | { ventaId: string },
    returnId: string,
    abono: number,
  ): Promise<CuentaCobrarData | null> {
    const clave = 'cuentaId' in donde ? donde.cuentaId : donde.ventaId;
    if (!esIdValido(clave)) return null;
    const empresa = empresaParaConsulta();
    const tieneAjuste = sql`exists (select 1 from ${AJ} where ${AJ.businessId} = ${empresa} and ${AJ.receivableId} = ${R.id} and ${AJ.returnId} = ${returnId})`;
    return this.pg.tenantTx(async (tx) => {
      const [candidata] = await tx
        .select({ id: R.id })
        .from(R)
        .where(
          and(
            eq(R.businessId, empresa),
            'cuentaId' in donde ? eq(R.id, donde.cuentaId) : eq(R.saleId, donde.ventaId),
            tieneAjuste,
          ),
        )
        .orderBy(asc(R.id))
        .limit(1);
      if (!candidata) return null;
      // Primero se borra el ajuste y solo se devuelve el abono si de verdad se
      // borró algo. Un `update … where exists (ajuste)` no basta: con READ
      // COMMITTED la subconsulta usa la foto inicial, y dos reversas a la vez
      // devolverían el monto dos veces (auditor-dinero). El `delete` bloquea
      // las filas del ajuste: la segunda reversa borra 0 y no suma, como el
      // `findOneAndUpdate` + `$pull` atómico de Mongo.
      const borrados = await tx
        .delete(AJ)
        .where(and(eq(AJ.businessId, empresa), eq(AJ.receivableId, candidata.id), eq(AJ.returnId, returnId)))
        .returning({ id: AJ.id });
      if (borrados.length === 0) return null;
      const [fila] = await tx
        .update(R)
        .set({ amount: sql`${R.amount} + ${abono}` })
        .where(and(eq(R.businessId, empresa), eq(R.id, candidata.id)))
        .returning();
      if (!fila) return null;
      return (await this.armar(tx, empresa, [fila]))[0]!;
    });
  }

  async fijarEstado(id: string, estado: ReceivableStatus): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx.update(R).set({ status: estado }).where(and(eq(R.businessId, empresa), eq(R.id, id))),
    );
  }

  async listarVivas(sedeIds: readonly string[] | null): Promise<CuentaViva[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: R.id, amount: R.amount, paidAmount: R.paidAmount, dueDate: R.dueDate })
        .from(R)
        .where(and(eq(R.businessId, empresa), inArray(R.status, ['open', 'partial']), condicionSedes(R.sedeId, sedeIds)))
        .orderBy(asc(R.id)),
    );
    return filas.map((f) => aPlanoPg<CuentaViva>(f));
  }
}
