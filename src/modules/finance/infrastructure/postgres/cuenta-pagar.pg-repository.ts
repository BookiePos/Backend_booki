import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  AbonoCondicionado,
  AbonoData,
  CuentaPagarData,
  CuentaViva,
  NuevaCuentaPagar,
} from '../../domain/finanzas';
import type { PayableStatus } from '../../domain/finance.constants';
import type { CuentaPagarRepository } from '../../domain/repositories/cuenta-pagar.repository';
import { aPlanoPg, binario, condicionSedes, limpiar } from './comun';
import { financePayablePayments as PP, financePayables as P } from './finance.schema';

type Fila = typeof P.$inferSelect;

/** Fila de abono → el abono del dominio (sin llaves ni campos vacíos). */
export function aAbono(f: Pick<typeof PP.$inferSelect, 'date' | 'amount' | 'method' | 'note' | 'userEmail'>): AbonoData {
  const abono: AbonoData = { date: f.date, amount: f.amount, userEmail: f.userEmail };
  if (f.method != null) abono.method = f.method;
  if (f.note != null) abono.note = f.note;
  return abono;
}

/** Cuentas por pagar sobre Postgres (`app.finance_payables` + hija `finance_payable_payments`). */
@Injectable()
export class CuentaPagarPgRepository implements CuentaPagarRepository {
  constructor(private readonly pg: PostgresService) {}

  /** Cuentas con sus abonos (en el orden en que entraron). Misma `tx`. */
  private async armar(tx: TxPg, empresa: string, filas: Fila[]): Promise<CuentaPagarData[]> {
    if (filas.length === 0) return [];
    const abonos = await tx
      .select()
      .from(PP)
      .where(and(eq(PP.businessId, empresa), inArray(PP.payableId, filas.map((f) => f.id))))
      .orderBy(asc(PP.seq));
    const porCuenta = new Map<string, AbonoData[]>();
    for (const a of abonos) {
      const lista = porCuenta.get(a.payableId) ?? [];
      lista.push(aAbono(a));
      porCuenta.set(a.payableId, lista);
    }
    return filas.map((f) => aPlanoPg<CuentaPagarData>({ ...f, payments: porCuenta.get(f.id) ?? [] }));
  }

  async listar(filtro: {
    sedeIds?: readonly string[] | null;
    estado?: PayableStatus;
  }): Promise<CuentaPagarData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(P)
        .where(
          and(
            eq(P.businessId, empresa),
            condicionSedes(P.sedeId, filtro.sedeIds),
            filtro.estado ? eq(P.status, filtro.estado) : undefined,
          ),
        )
        .orderBy(asc(binario(P.dueDate)), asc(P.id));
      return this.armar(tx, empresa, filas);
    });
  }

  async buscarPorId(id: string): Promise<CuentaPagarData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx.select().from(P).where(and(eq(P.businessId, empresa), eq(P.id, id)));
      return (await this.armar(tx, empresa, filas))[0] ?? null;
    });
  }

  async crear(nueva: NuevaCuentaPagar): Promise<CuentaPagarData> {
    const empresa = empresaParaConsulta();
    const { payments, ...resto } = nueva;
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .insert(P)
        .values({ ...limpiar(resto, ['createdByEmail']), id: nuevoId(), businessId: empresa } as typeof P.$inferInsert)
        .returning();
      if (payments?.length) {
        await tx.insert(PP).values(
          payments.map((a) => ({
            ...limpiar(a, ['userEmail']),
            id: nuevoId(),
            businessId: empresa,
            payableId: fila!.id,
            createdAt: new Date(),
          })) as (typeof PP.$inferInsert)[],
        );
      }
      return (await this.armar(tx, empresa, [fila!]))[0]!;
    });
  }

  async abonar(id: string, condicion: AbonoCondicionado): Promise<CuentaPagarData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const { abono } = condicion;
    return this.pg.tenantTx(async (tx) => {
      // Update atómico condicionado a lo que se leyó: ni resucita la CxP anulada
      // ni pisa un abono concurrente (si no casa, no devuelve filas).
      const [fila] = await tx
        .update(P)
        .set({ paidAmount: sql`${P.paidAmount} + ${abono.amount}`, status: condicion.estado as PayableStatus })
        .where(
          and(
            eq(P.businessId, empresa),
            eq(P.id, id),
            ne(P.status, 'void'),
            eq(P.paidAmount, condicion.paidAmountLeido),
          ),
        )
        .returning();
      if (!fila) return null;
      await tx.insert(PP).values({
        ...limpiar(abono, ['userEmail']),
        id: nuevoId(),
        businessId: empresa,
        payableId: id,
        createdAt: new Date(),
      } as typeof PP.$inferInsert);
      return (await this.armar(tx, empresa, [fila]))[0]!;
    });
  }

  async listarVivas(sedeIds: readonly string[] | null): Promise<CuentaViva[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: P.id, amount: P.amount, paidAmount: P.paidAmount, dueDate: P.dueDate })
        .from(P)
        .where(and(eq(P.businessId, empresa), inArray(P.status, ['open', 'partial']), condicionSedes(P.sedeId, sedeIds)))
        .orderBy(asc(P.id)),
    );
    return filas.map((f) => aPlanoPg<CuentaViva>(f));
  }
}
