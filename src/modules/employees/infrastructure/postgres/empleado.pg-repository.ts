import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, binario, esDuplicado, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import {
  EmpleadoDuplicadoError,
  type CambiosEmpleado,
  type DocumentoLegalData,
  type EmpleadoData,
  type EmpleadoResumen,
} from '../../domain/empleado';
import type { EmpleadoRepository } from '../../domain/repositories/empleado.repository';
import { employees as E } from './employees.schema';

type Fila = typeof E.$inferSelect;

const plano = (fila: Fila) => aPlanoPg<EmpleadoData>(fila);
const porNombre = () => [asc(binario(E.lastName)), asc(binario(E.firstName)), asc(E.id)];

/** Un documento del checklist como lo dejaba Mongoose: textos recortados, estado `pendiente` por defecto y sin claves vacías. */
function documentoLegal(d: DocumentoLegalData): DocumentoLegalData {
  const limpio = limpiar({ ...d, status: d.status ?? 'pendiente' }) as Record<string, unknown>;
  for (const k of Object.keys(limpio)) if (limpio[k] === null) delete limpio[k];
  return limpio as unknown as DocumentoLegalData;
}

/** Los cambios listos para escribir: textos recortados y el checklist normalizado. */
function valoresDe(cambios: CambiosEmpleado): Partial<typeof E.$inferInsert> {
  const valores = limpiar(cambios) as Record<string, unknown>;
  if (Array.isArray(valores.documents)) valores.documents = (valores.documents as DocumentoLegalData[]).map(documentoLegal);
  // `documents` no admite null (en Mongo `null` lo dejaba en su default `[]`).
  if (valores.documents === null) valores.documents = [];
  // Estos tienen default en Mongoose: quitarlos (`null`) los devuelve al default.
  if (valores.docType === null) valores.docType = 'CC';
  if (valores.contractType === null) valores.contractType = 'indefinido';
  if (valores.status === null) valores.status = 'activo';
  return valores as Partial<typeof E.$inferInsert>;
}

/**
 * Quién entra en la corrida de un periodo: activos con salario y retirados cuyo
 * retiro cae en el mes. Un activo con retiro anterior al periodo ya no se nomina
 * (quedó activo por error). Un activo sin fecha de retiro sí entra (en Mongo,
 * `$not: {$lt}` también casa con el campo ausente).
 */
export function condicionNominables(periodo: { desde: string; hasta: string }): SQL {
  return and(
    gt(E.salary, 0),
    or(
      and(eq(E.status, 'activo'), or(isNull(E.terminationDate), sql`${E.terminationDate} >= ${periodo.desde} collate "C"`)),
      and(
        eq(E.status, 'retirado'),
        sql`${E.terminationDate} >= ${periodo.desde} collate "C"`,
        sql`${E.terminationDate} <= ${periodo.hasta} collate "C"`,
      ),
    ),
  )!;
}

/** Empleados sobre Postgres (`app.employees`). El índice único es (empresa, tipo y número de documento). */
@Injectable()
export class EmpleadoPgRepository implements EmpleadoRepository {
  constructor(private readonly pg: PostgresService) {}

  async listar(sedeIds: readonly string[] | null): Promise<EmpleadoData[]> {
    if (sedeIds && sedeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(E)
        .where(and(eq(E.businessId, empresa), sedeIds ? inArray(E.sedeId, [...sedeIds]) : undefined))
        .orderBy(...porNombre()),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<EmpleadoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select().from(E).where(and(eq(E.businessId, empresa), eq(E.id, id))),
    );
    return fila ? plano(fila) : null;
  }

  async buscarPorIds(ids: readonly string[]): Promise<EmpleadoData[]> {
    const validos = ids.filter(esIdValido);
    if (validos.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx.select().from(E).where(and(eq(E.businessId, empresa), inArray(E.id, validos))).orderBy(asc(E.id)),
    );
    return filas.map(plano);
  }

  async listarNominables(periodo: { desde: string; hasta: string }, sedeId?: string): Promise<EmpleadoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(E)
        .where(and(eq(E.businessId, empresa), condicionNominables(periodo), sedeId ? eq(E.sedeId, sedeId) : undefined))
        .orderBy(...porNombre()),
    );
    return filas.map(plano);
  }

  async listarIdsDeSedes(sedeIds: readonly string[]): Promise<string[]> {
    if (sedeIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: E.id })
        .from(E)
        .where(and(eq(E.businessId, empresa), inArray(E.sedeId, [...sedeIds])))
        .orderBy(asc(E.id)),
    );
    return filas.map((f) => f.id);
  }

  async marcarRetiro(id: string, fechaRetiro: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(E)
        .set({ terminationDate: fechaRetiro, status: 'retirado' })
        .where(and(eq(E.businessId, empresa), eq(E.id, id))),
    );
  }

  async listarActivosDeSede(sedeId: string): Promise<EmpleadoData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(E)
        .where(and(eq(E.businessId, empresa), eq(E.sedeId, sedeId), eq(E.status, 'activo')))
        .orderBy(...porNombre()),
    );
    return filas.map(plano);
  }

  async listarActivosResumen(): Promise<EmpleadoResumen[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: E.id, firstName: E.firstName, lastName: E.lastName, docNumber: E.docNumber })
        .from(E)
        .where(and(eq(E.businessId, empresa), eq(E.status, 'activo')))
        .orderBy(asc(binario(E.firstName)), asc(binario(E.lastName)), asc(E.id)),
    );
    return filas.map((f) => ({ _id: f.id, firstName: f.firstName, lastName: f.lastName, docNumber: f.docNumber }));
  }

  async crear(cambios: CambiosEmpleado): Promise<EmpleadoData> {
    const empresa = empresaParaConsulta();
    const valores = valoresDe(cambios);
    try {
      const [fila] = await this.pg.tenantTx((tx) =>
        tx
          .insert(E)
          .values({ ...quitarNulos(valores), id: nuevoId(), businessId: empresa } as typeof E.$inferInsert)
          .returning(),
      );
      return plano(fila!);
    } catch (err) {
      if (esDuplicado(err)) throw new EmpleadoDuplicadoError(valores.docType ?? 'CC', valores.docNumber ?? '');
      throw err;
    }
  }

  async actualizar(id: string, cambios: CambiosEmpleado): Promise<EmpleadoData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(E.businessId, empresa), eq(E.id, id));
    const valores = valoresDe(cambios);
    // Con qué documento quedaría, para el error de duplicado (se lee antes: tras el 23505 la transacción queda abortada).
    let documento = { docType: '', docNumber: '' };
    try {
      return await this.pg.tenantTx(async (tx) => {
        const [previa] = await tx.select().from(E).where(donde);
        if (!previa) return null;
        documento = {
          docType: valores.docType ?? previa.docType,
          docNumber: valores.docNumber ?? previa.docNumber,
        };
        if (Object.keys(valores).length === 0) return plano(previa);
        const [fila] = await tx.update(E).set(valores).where(donde).returning();
        return fila ? plano(fila) : null;
      });
    } catch (err) {
      if (esDuplicado(err)) throw new EmpleadoDuplicadoError(documento.docType, documento.docNumber);
      throw err;
    }
  }

  async eliminar(id: string): Promise<void> {
    if (!esIdValido(id)) return;
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) => tx.delete(E).where(and(eq(E.businessId, empresa), eq(E.id, id))));
  }
}

/** En un insert, `null` = sin valor: se omite para que rija el default de la columna. */
function quitarNulos<T extends object>(valores: T): Partial<T> {
  return Object.fromEntries(Object.entries(valores).filter(([, v]) => v !== null)) as Partial<T>;
}
