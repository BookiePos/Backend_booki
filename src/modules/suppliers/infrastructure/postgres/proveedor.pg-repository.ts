import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, binario, conDuplicado, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { ProveedorRepository } from '../../domain/repositories/proveedor.repository';
import {
  ProveedorDuplicadoError,
  type CambiosProveedor,
  type NuevoProveedor,
  type ProveedorData,
} from '../../domain/supplier';
import type { SupplierDocType } from '../../domain/supplier.constants';
import { suppliers as P } from './suppliers.schema';

const plano = (fila: typeof P.$inferSelect) => aPlanoPg<ProveedorData>(fila);
const duplicado = () => new ProveedorDuplicadoError();

/** Proveedores sobre Postgres (`app.suppliers`). */
@Injectable()
export class ProveedorPgRepository implements ProveedorRepository {
  constructor(private readonly pg: PostgresService) {}

  async listar(soloActivos: boolean): Promise<ProveedorData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(P)
        .where(and(eq(P.businessId, empresa), soloActivos ? eq(P.active, true) : undefined))
        .orderBy(asc(binario(P.name)), asc(P.seq)),
    );
    return filas.map(plano);
  }

  async listarPorTipoDocumento(docType: SupplierDocType): Promise<ProveedorData[]> {
    const empresa = empresaParaConsulta();
    // Sin orden en Mongo (el natural = el de inserción): `seq` lo hace determinista.
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(P)
        .where(and(eq(P.businessId, empresa), eq(P.docType, docType)))
        .orderBy(asc(P.seq)),
    );
    return filas.map(plano);
  }

  async buscarPorId(id: string): Promise<ProveedorData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) => tx.select().from(P).where(and(eq(P.businessId, empresa), eq(P.id, id))));
    return fila ? plano(fila) : null;
  }

  async crear(nuevo: NuevoProveedor): Promise<ProveedorData> {
    const empresa = empresaParaConsulta();
    const [fila] = await conDuplicado(
      () =>
        this.pg.tenantTx((tx) =>
          tx
            .insert(P)
            .values({ ...limpiar(nuevo), id: nuevoId(), businessId: empresa } as typeof P.$inferInsert)
            .returning(),
        ),
      duplicado,
    );
    return plano(fila!);
  }

  async actualizar(id: string, cambios: CambiosProveedor): Promise<ProveedorData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const donde = and(eq(P.businessId, empresa), eq(P.id, id));
    const valores = limpiar(cambios) as Partial<typeof P.$inferInsert>;
    const fila = await conDuplicado(
      () =>
        this.pg.tenantTx(async (tx) =>
          Object.keys(valores).length === 0
            ? (await tx.select().from(P).where(donde))[0]
            : (await tx.update(P).set(valores).where(donde).returning())[0],
        ),
      duplicado,
    );
    return fila ? plano(fila) : null;
  }
}
