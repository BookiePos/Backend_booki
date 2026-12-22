import { Injectable } from "@nestjs/common";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { nuevoId } from "../../../../shared/db/ids";
import { PostgresService } from "../../../../shared/db/postgres.module";
import { dbNameForBusiness } from "../../../../shared/tenancy/tenant-context";
import { filaInsertada } from "./filas";
import type {
  BusinessPlanPatch,
  BusinessRecord,
  NewBusiness,
} from "../../domain/business";
import type { BusinessRepository } from "../../domain/repositories/business.repository";
import { businesses } from "./control.schema";

type Fila = typeof businesses.$inferSelect;

/** Fila → registro plano de dominio (los NULL de Postgres vuelven a `undefined`). */
function toBusinessRecord(f: Fila): BusinessRecord {
  return {
    id: f.id,
    name: f.name,
    nit: f.nit ?? undefined,
    plan: f.plan,
    tipoNegocio: f.tipoNegocio,
    status: f.status,
    trialEndsAt: f.trialEndsAt ?? undefined,
    dbName: f.dbName,
    ownerEmail: f.ownerEmail,
    addOns: f.addOns ?? undefined,
    docsThisMonth: f.docsThisMonth ?? undefined,
    docsPeriod: f.docsPeriod ?? undefined,
    docCredits: f.docCredits ?? undefined,
    docCreditPayments: f.docCreditPayments ?? undefined,
    scansThisMonth: f.scansThisMonth ?? undefined,
    scansPeriod: f.scansPeriod ?? undefined,
    createdAt: f.createdAt,
  };
}

/**
 * Empresas en el plano de control (`PostgresService.control`, sin empresa). Los
 * contadores de cupo son `update … where <condición> returning`: la condición es
 * el candado, y si no devuelve fila el cupo no se reclamó.
 */
@Injectable()
export class BusinessPgRepository implements BusinessRepository {
  constructor(private readonly pg: PostgresService) {}

  async create(input: NewBusiness): Promise<BusinessRecord> {
    const id = nuevoId();
    const fila = filaInsertada(
      await this.pg.control((tx) =>
        tx
          .insert(businesses)
          .values({
            id,
            name: input.name.trim(),
            nit: input.nit?.trim(),
            plan: input.plan,
            tipoNegocio: input.tipoNegocio,
            status: input.status,
            trialEndsAt: input.trialEndsAt,
            dbName: dbNameForBusiness(id),
            ownerEmail: input.ownerEmail.trim().toLowerCase(),
          })
          .returning(),
      ),
    );
    return toBusinessRecord(fila);
  }

  async deleteById(id: string): Promise<void> {
    await this.pg.control((tx) =>
      tx.delete(businesses).where(eq(businesses.id, id)),
    );
  }

  async findById(id: string): Promise<BusinessRecord | null> {
    const [fila] = await this.pg.control((tx) =>
      tx.select().from(businesses).where(eq(businesses.id, id)).limit(1),
    );
    return fila ? toBusinessRecord(fila) : null;
  }

  async listActive(): Promise<BusinessRecord[]> {
    const filas = await this.pg.control((tx) =>
      tx
        .select()
        .from(businesses)
        .where(inArray(businesses.status, ["trial", "active"]))
        .orderBy(asc(businesses.id)),
    );
    return filas.map(toBusinessRecord);
  }

  async existsByNit(nit: string): Promise<boolean> {
    const filas = await this.pg.control((tx) =>
      tx
        .select({ id: businesses.id })
        .from(businesses)
        .where(eq(businesses.nit, nit.trim()))
        .limit(1),
    );
    return filas.length > 0;
  }

  async updatePlan(
    id: string,
    patch: BusinessPlanPatch,
  ): Promise<BusinessRecord | null> {
    const set: Partial<typeof businesses.$inferInsert> = {};
    if (patch.plan !== undefined) set.plan = patch.plan;
    if (patch.addOns !== undefined) set.addOns = patch.addOns;
    if (patch.status !== undefined) set.status = patch.status;
    if (Object.keys(set).length === 0) return this.findById(id);
    const [fila] = await this.pg.control((tx) =>
      tx.update(businesses).set(set).where(eq(businesses.id, id)).returning(),
    );
    return fila ? toBusinessRecord(fila) : null;
  }

  async addDocCredits(
    id: string,
    docs: number,
    paymentId: string,
  ): Promise<void> {
    // Suma y registro del pago en UNA sentencia; un pago ya acreditado no casa el where.
    await this.pg.control((tx) =>
      tx
        .update(businesses)
        .set({
          docCredits: sql`coalesce(${businesses.docCredits}, 0) + ${docs}`,
          docCreditPayments: sql`coalesce(${businesses.docCreditPayments}, '[]'::jsonb) || jsonb_build_array(${paymentId}::text)`,
        })
        .where(
          and(
            eq(businesses.id, id),
            sql`not (coalesce(${businesses.docCreditPayments}, '[]'::jsonb) @> jsonb_build_array(${paymentId}::text))`,
          ),
        ),
    );
  }

  async resetDocsPeriodIfChanged(id: string, period: string): Promise<void> {
    await this.pg.control((tx) =>
      tx
        .update(businesses)
        .set({ docsPeriod: period, docsThisMonth: 0 })
        .where(
          and(
            eq(businesses.id, id),
            sql`${businesses.docsPeriod} is distinct from ${period}`,
          ),
        ),
    );
  }

  async takeMonthlyDocument(id: string, base: number): Promise<boolean> {
    const filas = await this.pg.control((tx) =>
      tx
        .update(businesses)
        .set({
          docsThisMonth: sql`coalesce(${businesses.docsThisMonth}, 0) + 1`,
        })
        .where(
          and(
            eq(businesses.id, id),
            sql`coalesce(${businesses.docsThisMonth}, 0) < ${base}`,
          ),
        )
        .returning({ id: businesses.id }),
    );
    return filas.length > 0;
  }

  async takeDocCredit(id: string): Promise<boolean> {
    const filas = await this.pg.control((tx) =>
      tx
        .update(businesses)
        .set({
          docCredits: sql`${businesses.docCredits} - 1`,
          docsThisMonth: sql`coalesce(${businesses.docsThisMonth}, 0) + 1`,
        })
        .where(and(eq(businesses.id, id), gt(businesses.docCredits, 0)))
        .returning({ id: businesses.id }),
    );
    return filas.length > 0;
  }

  async refundDocCredit(id: string, period: string): Promise<void> {
    await this.pg.control((tx) =>
      tx
        .update(businesses)
        .set({
          docCredits: sql`coalesce(${businesses.docCredits}, 0) + 1`,
          docsThisMonth: sql`case when ${businesses.docsPeriod} = ${period} then greatest(0, coalesce(${businesses.docsThisMonth}, 0) - 1) else ${businesses.docsThisMonth} end`,
        })
        .where(eq(businesses.id, id)),
    );
  }

  async refundMonthlyDocument(id: string, period: string): Promise<void> {
    await this.pg.control((tx) =>
      tx
        .update(businesses)
        .set({ docsThisMonth: sql`${businesses.docsThisMonth} - 1` })
        .where(
          and(
            eq(businesses.id, id),
            eq(businesses.docsPeriod, period),
            gt(businesses.docsThisMonth, 0),
          ),
        ),
    );
  }

  async resetScansPeriodIfChanged(id: string, period: string): Promise<void> {
    await this.pg.control((tx) =>
      tx
        .update(businesses)
        .set({ scansPeriod: period, scansThisMonth: 0 })
        .where(
          and(
            eq(businesses.id, id),
            sql`${businesses.scansPeriod} is distinct from ${period}`,
          ),
        ),
    );
  }

  async takeScan(id: string, base: number): Promise<boolean> {
    const filas = await this.pg.control((tx) =>
      tx
        .update(businesses)
        .set({
          scansThisMonth: sql`coalesce(${businesses.scansThisMonth}, 0) + 1`,
        })
        .where(
          and(
            eq(businesses.id, id),
            sql`coalesce(${businesses.scansThisMonth}, 0) < ${base}`,
          ),
        )
        .returning({ id: businesses.id }),
    );
    return filas.length > 0;
  }
}
