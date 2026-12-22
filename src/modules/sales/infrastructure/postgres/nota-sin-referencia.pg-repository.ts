import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { NotaSinReferenciaData } from '../../domain/nota-sin-referencia';
import { ClaveDuplicadaError } from '../../domain/repositories/errores';
import type {
  CambiosNotaSinReferencia,
  NotaSinReferenciaRepository,
  NuevaNotaSinReferencia,
} from '../../domain/repositories/nota-sin-referencia.repository';
import { aPlanoPg, cambiosConNulos, indiceDuplicado } from './comun';
import { notasSinReferencia as N, notasSinReferenciaAsignaciones as A } from './sales.schema';

type FilaNota = typeof N.$inferSelect;
type Asignacion = NotaSinReferenciaData['asignaciones'][number];

/**
 * Descuentos sin referencia sobre Postgres. Las asignaciones a ventas van en
 * una tabla hija (`notas_sin_referencia_asignaciones`) porque se buscan por
 * venta (`listarConAsignacionA`). La llave de idempotencia es un índice único.
 */
@Injectable()
export class NotaSinReferenciaPgRepository implements NotaSinReferenciaRepository {
  constructor(private readonly pg: PostgresService) {}

  /** Arma las notas con sus asignaciones (segunda consulta en la misma `tx`). */
  private async armar(tx: TxPg, filas: FilaNota[], empresa: string): Promise<NotaSinReferenciaData[]> {
    if (filas.length === 0) return [];
    const hijas = await tx
      .select()
      .from(A)
      .where(
        and(
          eq(A.businessId, empresa),
          inArray(
            A.notaId,
            filas.map((f) => f.id),
          ),
        ),
      )
      .orderBy(asc(A.position));
    const porNota = new Map<string, Asignacion[]>();
    for (const h of hijas) {
      const lista = porNota.get(h.notaId) ?? [];
      lista.push({ saleId: h.saleId, productId: h.productId, amount: h.amount, tax: h.tax });
      porNota.set(h.notaId, lista);
    }
    return filas.map((f) => ({
      ...aPlanoPg<NotaSinReferenciaData>(f, ['procesandoHasta']),
      asignaciones: porNota.get(f.id) ?? [],
    }));
  }

  private async reemplazarAsignaciones(tx: TxPg, empresa: string, notaId: string, lista: readonly Asignacion[]) {
    await tx.delete(A).where(and(eq(A.businessId, empresa), eq(A.notaId, notaId)));
    if (lista.length === 0) return;
    await tx.insert(A).values(
      lista.map((a, position) => ({
        id: nuevoId(),
        businessId: empresa,
        notaId,
        position,
        saleId: a.saleId,
        productId: a.productId,
        amount: a.amount,
        tax: a.tax,
      })),
    );
  }

  async crear(datos: NuevaNotaSinReferencia): Promise<NotaSinReferenciaData> {
    const empresa = empresaParaConsulta();
    try {
      return await this.pg.tenantTx(async (tx) => {
        const [fila] = await tx
          .insert(N)
          .values({
            id: nuevoId(),
            businessId: empresa,
            sedeId: datos.sedeId,
            customerId: datos.customerId,
            customerName: datos.customerName?.trim() ?? null,
            docNumber: datos.docNumber.trim(),
            concepto: datos.concepto,
            desde: datos.desde,
            hasta: datos.hasta,
            amount: datos.amount,
            iva: (datos as { iva?: number }).iva ?? 0,
            inc: (datos as { inc?: number }).inc ?? 0,
            refundMethod: datos.refundMethod,
            reason: datos.reason.trim(),
            idempotencyKey: datos.idempotencyKey.trim(),
            estado: datos.estado ?? 'en_curso',
            procesandoHasta: datos.procesandoHasta ?? null,
            userId: datos.userId.trim(),
            userEmail: datos.userEmail.trim(),
          })
          .returning();
        return (await this.armar(tx, [fila!], empresa))[0]!;
      });
    } catch (err) {
      if (indiceDuplicado(err) !== null) throw new ClaveDuplicadaError('llave_de_nota');
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<NotaSinReferenciaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(N)
        .where(and(eq(N.businessId, empresa), eq(N.id, id)));
      return (await this.armar(tx, filas, empresa))[0] ?? null;
    });
  }

  async buscarPorLlave(llave: string): Promise<NotaSinReferenciaData | null> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(N)
        .where(and(eq(N.businessId, empresa), eq(N.idempotencyKey, llave)));
      return (await this.armar(tx, filas, empresa))[0] ?? null;
    });
  }

  async listarDeSede(sedeId: string, limite: number): Promise<NotaSinReferenciaData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(N)
        .where(and(eq(N.businessId, empresa), eq(N.sedeId, sedeId)))
        .orderBy(desc(N.createdAt), desc(N.seq))
        .limit(limite);
      return this.armar(tx, filas, empresa);
    });
  }

  async listarConAsignacionA(ventaId: string): Promise<NotaSinReferenciaData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(N)
        .where(
          and(
            eq(N.businessId, empresa),
            sql`exists (select 1 from ${A} where ${A.businessId} = ${empresa} and ${A.notaId} = ${N.id}
              and ${A.saleId} = ${ventaId})`,
          ),
        )
        .orderBy(asc(N.createdAt), asc(N.seq));
      return this.armar(tx, filas, empresa);
    });
  }

  /** Un campo con `undefined` se quita (queda `null`); `asignaciones` se reemplaza entera. */
  async actualizar(id: string, cambios: CambiosNotaSinReferencia): Promise<void> {
    const empresa = empresaParaConsulta();
    const { asignaciones, ...resto } = cambios as CambiosNotaSinReferencia & { asignaciones?: Asignacion[] };
    const set = cambiosConNulos(resto);
    await this.pg.tenantTx(async (tx) => {
      if (Object.keys(set).length) {
        await tx
          .update(N)
          .set(set)
          .where(and(eq(N.businessId, empresa), eq(N.id, id)));
      }
      if ('asignaciones' in cambios && asignaciones) await this.reemplazarAsignaciones(tx, empresa, id, asignaciones);
    });
  }

  async tomarTurno(id: string, hasta: Date, ahora: Date): Promise<NotaSinReferenciaData | null> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .update(N)
        .set({ procesandoHasta: hasta })
        .where(
          and(
            eq(N.businessId, empresa),
            eq(N.id, id),
            ne(N.estado, 'completa'),
            or(isNull(N.procesandoHasta), lt(N.procesandoHasta, ahora)),
          ),
        )
        .returning();
      return (await this.armar(tx, filas, empresa))[0] ?? null;
    });
  }

  async soltarTurno(id: string, turno: Date): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(N)
        .set({ procesandoHasta: null })
        .where(and(eq(N.businessId, empresa), eq(N.id, id), eq(N.procesandoHasta, turno))),
    );
  }

  async listarVaradas(antesDe: Date, ahora: Date, limite: number): Promise<NotaSinReferenciaData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(N)
        .where(
          and(
            eq(N.businessId, empresa),
            eq(N.estado, 'en_curso'),
            lt(N.createdAt, antesDe),
            or(isNull(N.procesandoHasta), lt(N.procesandoHasta, ahora)),
          ),
        )
        .orderBy(asc(N.createdAt), asc(N.seq))
        .limit(limite);
      return this.armar(tx, filas, empresa);
    });
  }

  async eliminar(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx(async (tx) => {
      await tx.delete(A).where(and(eq(A.businessId, empresa), eq(A.notaId, id)));
      await tx.delete(N).where(and(eq(N.businessId, empresa), eq(N.id, id)));
    });
  }
}
