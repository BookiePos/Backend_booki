import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gte, inArray, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import { esLlaveDuplicada } from '../../../sedes/infrastructure/postgres/errores-pg';
import {
  CajaYaAbiertaError,
  type CierreSesionCaja,
  type NuevaSesionCaja,
  type SesionCaja,
} from '../../domain/caja';
import type { SesionCajaRepository } from '../../domain/repositories/sesion-caja.repository';
import { cajaSessions as S } from './caja.schema';

function aSesion(f: typeof S.$inferSelect): SesionCaja {
  const { businessId: _b, ...resto } = f;
  const plano: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(resto)) if (v !== null && v !== undefined) plano[k] = v;
  return { ...plano, id: f.id, _id: f.id } as unknown as SesionCaja;
}

/**
 * Turnos de caja sobre Postgres (`app.caja_sessions`). El índice único parcial
 * (sede, status = open) garantiza una sola caja abierta por sede.
 */
@Injectable()
export class SesionCajaPgRepository implements SesionCajaRepository {
  constructor(private readonly pg: PostgresService) {}

  private lista(donde: SQL | undefined, orden: SQL[]): Promise<SesionCaja[]> {
    const empresa = empresaParaConsulta();
    return this.pg
      .tenantTx((tx) =>
        tx
          .select()
          .from(S)
          .where(and(eq(S.businessId, empresa), donde))
          .orderBy(...orden, desc(S.id)),
      )
      .then((filas) => filas.map(aSesion));
  }

  async buscarAbierta(sedeId: string): Promise<SesionCaja | null> {
    return (await this.lista(and(eq(S.sedeId, sedeId), eq(S.status, 'open')), []))[0] ?? null;
  }

  async buscarPorId(id: string): Promise<SesionCaja | null> {
    if (!esIdValido(id)) return null;
    return (await this.lista(eq(S.id, id), []))[0] ?? null;
  }

  async agregarNotaOffline(id: string, nota: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(S)
        .set({ offlineNotes: sql`array_append(coalesce(${S.offlineNotes}, '{}'::text[]), ${nota})` })
        .where(and(eq(S.businessId, empresa), eq(S.id, id))),
    );
  }

  async abrir(nueva: NuevaSesionCaja): Promise<SesionCaja> {
    const empresa = empresaParaConsulta();
    try {
      const [fila] = await this.pg.tenantTx((tx) =>
        tx
          .insert(S)
          .values({ ...nueva, id: nuevoId(), businessId: empresa, status: 'open' })
          .returning(),
      );
      return aSesion(fila!);
    } catch (err) {
      // Índice único parcial: dos aperturas concurrentes en la misma sede.
      if (esLlaveDuplicada(err)) throw new CajaYaAbiertaError();
      throw err;
    }
  }

  async cerrar(id: string, cierre: CierreSesionCaja): Promise<SesionCaja> {
    const empresa = empresaParaConsulta();
    // Lo no informado (desglose, nota) no se escribe: el turno no lo tenía.
    const campos = Object.fromEntries(Object.entries({ ...cierre, status: 'closed' }).filter(([, v]) => v !== undefined));
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .update(S)
        .set(campos)
        .where(and(eq(S.businessId, empresa), eq(S.id, id)))
        .returning(),
    );
    if (!fila) throw new Error(`No existe el turno de caja ${id}`);
    return aSesion(fila);
  }

  async listarDelDia(
    sedeIds: readonly string[],
    rango: { desde: Date; hasta: Date },
    incluirAbiertas: boolean,
  ): Promise<SesionCaja[]> {
    if (sedeIds.length === 0) return [];
    const delDia = and(gte(S.openedAt, rango.desde), lt(S.openedAt, rango.hasta));
    return this.lista(and(inArray(S.sedeId, [...sedeIds]), incluirAbiertas ? or(delDia, eq(S.status, 'open')) : delDia), [
      desc(S.openedAt),
    ]);
  }

  async listarAbiertas(sedeIds: readonly string[] | null): Promise<SesionCaja[]> {
    if (sedeIds && sedeIds.length === 0) return [];
    return this.lista(and(eq(S.status, 'open'), sedeIds ? inArray(S.sedeId, [...sedeIds]) : undefined), [
      asc(S.openedAt),
    ]);
  }

  async listarCerradas(
    rango: { desde: Date; hasta: Date },
    sedeIds: readonly string[] | null,
  ): Promise<SesionCaja[]> {
    if (sedeIds && sedeIds.length === 0) return [];
    return this.lista(
      and(
        eq(S.status, 'closed'),
        gte(S.closedAt, rango.desde),
        lte(S.closedAt, rango.hasta),
        sedeIds ? inArray(S.sedeId, [...sedeIds]) : undefined,
      ),
      [desc(S.closedAt)],
    );
  }

  async historial(sedeId: string, pagina: number, limite: number): Promise<{ total: number; rows: SesionCaja[] }> {
    const empresa = empresaParaConsulta();
    const donde = and(eq(S.businessId, empresa), eq(S.sedeId, sedeId));
    return this.pg.tenantTx(async (tx) => {
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(S).where(donde);
      const filas = await tx
        .select()
        .from(S)
        .where(donde)
        .orderBy(desc(S.openedAt), desc(S.id))
        .limit(limite)
        .offset((pagina - 1) * limite);
      return { total: n, rows: filas.map(aSesion) };
    });
  }
}
