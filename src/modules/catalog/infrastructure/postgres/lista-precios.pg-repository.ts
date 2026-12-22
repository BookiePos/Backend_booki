import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { aPlanoPg, binario, limpiar } from '../../../../shared/db/pg-comun';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type {
  CambiosListaPrecios,
  ListaPreciosData,
  ListaPreciosItemData,
  NuevaListaPrecios,
} from '../../domain/producto-vendible';
import type { ListaPreciosRepository } from '../../domain/repositories/lista-precios.repository';
import { priceListItems as I, priceLists as L } from './catalog.schema';

type FilaLista = typeof L.$inferSelect;

/** Una lista con sus renglones (en el orden del arreglo de Mongo). */
function aLista(fila: FilaLista, items: (typeof I.$inferSelect)[]): ListaPreciosData {
  return {
    ...aPlanoPg<ListaPreciosData>(fila),
    items: items.map(
      (i) => ({ catalogProductId: i.catalogProductId, price: i.price, ...(i.minQty !== null ? { minQty: i.minQty } : {}) }),
    ),
  };
}

/** Los renglones de esas listas, en la misma `tx`. */
async function armar(tx: TxPg, empresa: string, filas: FilaLista[]): Promise<ListaPreciosData[]> {
  if (filas.length === 0) return [];
  const items = await tx
    .select()
    .from(I)
    .where(
      and(
        eq(I.businessId, empresa),
        inArray(
          I.priceListId,
          filas.map((f) => f.id),
        ),
      ),
    )
    .orderBy(asc(I.position));
  return filas.map((f) =>
    aLista(
      f,
      items.filter((i) => i.priceListId === f.id),
    ),
  );
}

const filasDe = (listaId: string, empresa: string, items: ListaPreciosItemData[]) =>
  items.map((i, posicion) => ({
    id: nuevoId(),
    businessId: empresa,
    priceListId: listaId,
    position: posicion,
    catalogProductId: i.catalogProductId,
    price: i.price,
    minQty: i.minQty ?? null,
  }));

/**
 * Listas de precios sobre Postgres: `app.price_lists` y su hija
 * `app.price_list_items` (renglones). Reemplazar los renglones es borrar e
 * insertar dentro de la misma `tx`, con la fila de la lista bloqueada
 * (`for update`): dos `actualizar` a la vez se serializan y la lista queda con
 * los renglones de UNO de los dos, nunca mezclados (en Mongo, `save` reemplazaba
 * el arreglo entero).
 */
@Injectable()
export class ListaPreciosPgRepository implements ListaPreciosRepository {
  constructor(private readonly pg: PostgresService) {}

  async listar(soloActivas: boolean): Promise<ListaPreciosData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select()
        .from(L)
        .where(and(eq(L.businessId, empresa), soloActivas ? eq(L.active, true) : undefined))
        .orderBy(asc(binario(L.name)), asc(L.seq));
      return armar(tx, empresa, filas);
    });
  }

  async buscarPorId(id: string): Promise<ListaPreciosData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx.select().from(L).where(and(eq(L.businessId, empresa), eq(L.id, id)));
      return (await armar(tx, empresa, filas))[0] ?? null;
    });
  }

  async crear(nueva: NuevaListaPrecios): Promise<ListaPreciosData> {
    const empresa = empresaParaConsulta();
    const { items, ...resto } = nueva;
    return this.pg.tenantTx(async (tx) => {
      const [fila] = await tx
        .insert(L)
        .values({ ...limpiar(resto), id: nuevoId(), businessId: empresa } as typeof L.$inferInsert)
        .returning();
      if (items.length > 0) await tx.insert(I).values(filasDe(fila!.id, empresa, items));
      return (await armar(tx, empresa, [fila!]))[0]!;
    });
  }

  async actualizar(id: string, cambios: CambiosListaPrecios): Promise<ListaPreciosData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    const { items, ...resto } = cambios;
    const valores = limpiar(resto) as Partial<typeof L.$inferInsert>;
    return this.pg.tenantTx(async (tx) => {
      const donde = and(eq(L.businessId, empresa), eq(L.id, id));
      const [actual] = await tx.select({ id: L.id }).from(L).where(donde).for('update');
      if (!actual) return null;
      if (items !== undefined) {
        await tx.delete(I).where(and(eq(I.businessId, empresa), eq(I.priceListId, id)));
        if (items.length > 0) await tx.insert(I).values(filasDe(id, empresa, items));
      }
      // Cambiar solo los renglones también cuenta como modificar la lista.
      if (Object.keys(valores).length > 0 || items !== undefined) {
        await tx
          .update(L)
          .set({ ...valores, updatedAt: new Date() })
          .where(donde);
      }
      const filas = await tx.select().from(L).where(donde);
      return (await armar(tx, empresa, filas))[0] ?? null;
    });
  }
}
