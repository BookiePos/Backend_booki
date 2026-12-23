import { Injectable } from '@nestjs/common';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, esDuplicado } from '../../../../shared/db/pg-comun';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { AliasProveedorData, NuevoAliasProveedor } from '../../domain/factura-escaneada';
import type { AliasProveedorRepository } from '../../domain/repositories/alias-proveedor.repository';
import { errorDuplicado } from './comun';
import { supplierItemAliases as t } from './invoice-scan.schema';

const plano = (f: typeof t.$inferSelect): AliasProveedorData => aPlanoPg<AliasProveedorData>(f);

/**
 * Nombres de proveedor sobre Postgres (`app.supplier_item_aliases`). Mismas
 * consultas que `AliasProveedorMongoRepository`.
 */
@Injectable()
export class AliasProveedorPgRepository implements AliasProveedorRepository {
  constructor(private readonly pg: PostgresService) {}

  async registrar(datos: {
    supplierId: string;
    rawText: string;
    textoOriginal: string;
    productId: string;
    contenido?: number;
  }): Promise<void> {
    const empresa = empresaParaConsulta();
    const ahora = new Date();
    // Solo se guarda un contenido confirmado: un renglón sin contenido no borra el aprendido.
    const contenido = datos.contenido && datos.contenido > 0 ? datos.contenido : undefined;
    // Upsert atómico por (empresa, proveedor, texto): `$set` + `$setOnInsert` + `$inc` de Mongo.
    await this.pg.tenantTx((tx) =>
      tx
        .insert(t)
        .values({
          id: nuevoId(),
          businessId: empresa,
          supplierId: datos.supplierId,
          rawText: datos.rawText,
          productId: datos.productId,
          textoOriginal: datos.textoOriginal,
          contenido: contenido ?? null,
          hits: 1,
          lastUsedAt: ahora,
        })
        .onConflictDoUpdate({
          target: [t.businessId, t.supplierId, t.rawText],
          set: {
            productId: datos.productId,
            lastUsedAt: ahora,
            ...(contenido !== undefined ? { contenido } : {}),
            hits: sql`${t.hits} + 1`,
          },
        }),
    );
  }

  async listar(filtro: { productId?: string; supplierId?: string }): Promise<AliasProveedorData[]> {
    const empresa = empresaParaConsulta();
    const condiciones: SQL[] = [eq(t.businessId, empresa)];
    if (filtro.productId) condiciones.push(eq(t.productId, filtro.productId));
    if (filtro.supplierId) condiciones.push(eq(t.supplierId, filtro.supplierId));
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(t)
        .where(and(...condiciones))
        // En Mongo el descendente deja los vacíos al final.
        .orderBy(sql`${t.lastUsedAt} desc nulls last`, desc(t.updatedAt), desc(t.seq))
        .limit(500),
    );
    return filas.map(plano);
  }

  async listarDeProveedor(supplierId: string): Promise<AliasProveedorData[]> {
    if (!esIdValido(supplierId)) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(t)
        .where(and(eq(t.businessId, empresa), eq(t.supplierId, supplierId)))
        .orderBy(t.seq),
    );
    return filas.map(plano);
  }

  async buscarPorProveedorYTexto(supplierId: string, rawText: string): Promise<AliasProveedorData | null> {
    const empresa = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .select()
        .from(t)
        .where(and(eq(t.businessId, empresa), eq(t.supplierId, supplierId), eq(t.rawText, rawText)))
        .limit(1),
    );
    return f ? plano(f) : null;
  }

  async crear(datos: NuevoAliasProveedor): Promise<AliasProveedorData> {
    const empresa = empresaParaConsulta();
    try {
      const [f] = await this.pg.tenantTx((tx) =>
        tx
          .insert(t)
          .values({
            id: nuevoId(),
            businessId: empresa,
            supplierId: datos.supplierId,
            rawText: datos.rawText.trim(), // `trim: true`
            textoOriginal: datos.textoOriginal.trim(),
            productId: datos.productId,
            contenido: datos.contenido ?? null,
            hits: 0,
          })
          .returning(),
      );
      return plano(f!);
    } catch (err) {
      if (esDuplicado(err)) throw errorDuplicado('supplier_item_aliases.supplierId_rawText');
      throw err;
    }
  }

  async actualizar(id: string, cambios: { productId?: string; contenido?: number | null }): Promise<boolean> {
    if (!esIdValido(id)) return false;
    const empresa = empresaParaConsulta();
    const set: { productId?: string; contenido?: number | null } = {};
    if (cambios.productId) set.productId = cambios.productId;
    if (cambios.contenido !== undefined) set.contenido = cambios.contenido; // `null` lo quita
    const donde = and(eq(t.businessId, empresa), eq(t.id, id));
    const filas = await this.pg.tenantTx((tx) =>
      Object.keys(set).length
        ? tx.update(t).set(set).where(donde).returning({ id: t.id })
        : tx.select({ id: t.id }).from(t).where(donde),
    );
    return filas.length > 0;
  }

  async eliminar(id: string): Promise<boolean> {
    if (!esIdValido(id)) return false;
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx.delete(t).where(and(eq(t.businessId, empresa), eq(t.id, id))).returning({ id: t.id }),
    );
    return filas.length > 0;
  }
}
