import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, conDuplicado, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import {
  PagoPrestacionDuplicadoError,
  type FiltroPagosPrestaciones,
  type NuevoPagoPrestacion,
  type PagoPrestacionData,
} from '../../domain/nomina';
import type { TipoPrestacion } from '../../domain/pago-prestacion';
import type { PagoPrestacionRepository } from '../../domain/repositories/pago-prestacion.repository';
import { payrollPagosPrestaciones as P } from './payroll.schema';

/** Fila → pago del dominio: `pago {medio, fecha}` sale como subobjeto. */
function plano(fila: typeof P.$inferSelect): PagoPrestacionData {
  const { pagoMedio, pagoFecha, ...resto } = fila;
  const base = aPlanoPg<PagoPrestacionData>(resto);
  base.pago = { medio: pagoMedio, fecha: pagoFecha };
  return base;
}

/**
 * Pagos de prestaciones sobre Postgres (`app.payroll_pagos_prestaciones`). El
 * índice único parcial `pago_prestacion_vivo_unico` deja un pago vivo por
 * (trabajador, prestación, tramo).
 */
@Injectable()
export class PagoPrestacionPgRepository implements PagoPrestacionRepository {
  constructor(private readonly pg: PostgresService) {}

  async crear(nuevo: NuevoPagoPrestacion): Promise<PagoPrestacionData> {
    const empresa = empresaParaConsulta();
    const { pago, ...resto } = nuevo;
    const [fila] = await conDuplicado(
      () =>
        this.pg.tenantTx((tx) =>
          tx
            .insert(P)
            .values({
              ...limpiar(resto),
              pagoMedio: pago.medio,
              pagoFecha: pago.fecha,
              id: nuevoId(),
              businessId: empresa,
            } as typeof P.$inferInsert)
            .returning(),
        ),
      () => new PagoPrestacionDuplicadoError(),
    );
    return plano(fila!);
  }

  async buscarPorId(id: string): Promise<PagoPrestacionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(P).where(and(eq(P.businessId, empresa), eq(P.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async buscarVivo(employeeId: string, tipo: TipoPrestacion, desde: string, hasta: string): Promise<PagoPrestacionData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(P)
        .where(
          and(
            eq(P.businessId, empresa),
            eq(P.employeeId, employeeId),
            eq(P.tipo, tipo),
            eq(P.estado, 'registrado'),
            eq(P.periodoDesde, desde),
            eq(P.periodoHasta, hasta),
          ),
        )
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  async buscarCruzado(employeeId: string, tipo: TipoPrestacion, desde: string, hasta: string): Promise<PagoPrestacionData | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(P)
        .where(
          and(
            eq(P.businessId, empresa),
            eq(P.employeeId, employeeId),
            eq(P.tipo, tipo),
            eq(P.estado, 'registrado'),
            lte(P.periodoDesde, hasta),
            gte(P.periodoHasta, desde),
          ),
        )
        .orderBy(asc(P.seq))
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  async listarRegistradosPagadosEntre(desde: string, hasta: string): Promise<PagoPrestacionData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(P)
        .where(and(eq(P.businessId, empresa), eq(P.estado, 'registrado'), gte(P.pagoFecha, desde), lte(P.pagoFecha, hasta)))
        .orderBy(asc(P.seq)),
    );
    return filas.map(plano);
  }

  /** Por fecha de pago, el más reciente primero, hasta 300; a igual fecha, el último en entrar. */
  async listar(filtro: FiltroPagosPrestaciones): Promise<PagoPrestacionData[]> {
    if (filtro.employeeIds && filtro.employeeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(P)
        .where(
          and(
            eq(P.businessId, empresa),
            filtro.employeeIds ? inArray(P.employeeId, [...filtro.employeeIds]) : undefined,
            filtro.anio ? gte(P.pagoFecha, `${filtro.anio}-01-01`) : undefined,
            filtro.anio ? lte(P.pagoFecha, `${filtro.anio}-12-31`) : undefined,
            filtro.incluirAnulados ? undefined : eq(P.estado, 'registrado'),
          ),
        )
        .orderBy(desc(sql`${P.pagoFecha} collate "C"`), desc(P.createdAt), desc(P.seq))
        .limit(300),
    );
    return filas.map(plano);
  }

  /** Candado: `update … where estado = 'registrado' returning`; de dos anulaciones a la vez, una sola gana. */
  async anular(
    id: string,
    anulacion: { anuladoPor?: string; anuladoEn: Date; motivoAnulacion?: string },
  ): Promise<PagoPrestacionData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .update(P)
        .set({
          estado: 'anulado',
          anuladoEn: anulacion.anuladoEn,
          ...(anulacion.anuladoPor === undefined ? {} : { anuladoPor: anulacion.anuladoPor.trim() }),
          ...(anulacion.motivoAnulacion ? { motivoAnulacion: anulacion.motivoAnulacion.trim() } : {}),
        })
        .where(and(eq(P.businessId, empresa), eq(P.id, id), eq(P.estado, 'registrado')))
        .returning(),
    );
    return fila ? plano(fila) : null;
  }
}
