import { Injectable } from '@nestjs/common';
import { and, asc, eq, or, sql } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, binario, conDuplicado, escaparLike, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import {
  ClienteDuplicadoError,
  type CambiosCliente,
  type ClienteData,
  type NuevoCliente,
} from '../../domain/customer';
import type { ClienteRepository } from '../../domain/repositories/cliente.repository';
import { customers as C } from './customers.schema';

const plano = (fila: typeof C.$inferSelect) => aPlanoPg<ClienteData>(fila);
const duplicado = () => new ClienteDuplicadoError();

/** Clientes sobre Postgres (`app.customers`). */
@Injectable()
export class ClientePgRepository implements ClienteRepository {
  constructor(private readonly pg: PostgresService) {}

  async listar(filtro: { busqueda?: string; incluirInactivos: boolean }, limite: number): Promise<ClienteData[]> {
    const empresa = empresaParaConsulta();
    const condiciones = [eq(C.businessId, empresa)];
    if (!filtro.incluirInactivos) condiciones.push(eq(C.active, true));
    if (filtro.busqueda) {
      // Texto literal (la regex de Mongo se construía con el texto escapado): se
      // escapan los comodines de `like`. Sin distinguir mayúsculas, como la `i`.
      const patron = `%${escaparLike(filtro.busqueda.trim())}%`;
      condiciones.push(
        or(
          sql`${C.name} ilike ${patron} escape '\\'`,
          sql`${C.docNumber} ilike ${patron} escape '\\'`,
          sql`${C.phone} ilike ${patron} escape '\\'`,
        )!,
      );
    }
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(C)
        .where(and(...condiciones))
        .orderBy(asc(binario(C.name)), asc(C.seq))
        .limit(limite),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<ClienteData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) => tx.select().from(C).where(and(eq(C.businessId, empresa), eq(C.id, id))));
    return fila ? plano(fila) : null;
  }

  async crear(nuevo: NuevoCliente): Promise<ClienteData> {
    const empresa = empresaParaConsulta();
    const [fila] = await conDuplicado(
      () =>
        this.pg.tenantTx((tx) =>
          tx
            .insert(C)
            .values({ ...limpiar(nuevo), id: nuevoId(), businessId: empresa } as typeof C.$inferInsert)
            .returning(),
        ),
      duplicado,
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: CambiosCliente): Promise<ClienteData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(C.businessId, empresa), eq(C.id, id));
    // `undefined` = no tocar; `null` = quitar el campo (columna null).
    const valores = limpiar(cambios) as Partial<typeof C.$inferInsert>;
    const fila = await conDuplicado(
      () =>
        this.pg.tenantTx(async (tx) =>
          Object.keys(valores).length === 0
            ? (await tx.select().from(C).where(donde))[0]
            : (await tx.update(C).set(valores).where(donde).returning())[0],
        ),
      duplicado,
    );
    return fila ? plano(fila) : null;
  }
}
