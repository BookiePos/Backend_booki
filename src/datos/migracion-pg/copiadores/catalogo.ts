import {
  catalogProductLines,
  catalogProducts,
  priceListItems,
  priceLists,
} from '../../../modules/catalog/infrastructure/postgres/catalog.schema';
import { customers } from '../../../modules/customers/infrastructure/postgres/customers.schema';
import { deliveryZones } from '../../../modules/delivery/infrastructure/postgres/delivery.schema';
import { discounts } from '../../../modules/discounts/infrastructure/postgres/discounts.schema';
import { suppliers } from '../../../modules/suppliers/infrastructure/postgres/suppliers.schema';
import { directo } from '../definir';
import { sql } from 'drizzle-orm';
import type { Copiador, Verificacion } from '../tipos';
import { cifraPg, mapearConHijas } from './comun';

/** Conteo o suma de cantidades de una de las dos listas de un producto (la tabla las mezcla por `kind`). */
const lineasPorTipo = (kind: 'recipe' | 'packaging', que: 'conteo' | 'suma'): Verificacion => ({
  nombre: `${que === 'conteo' ? 'conteo' : 'suma qty'} de ${kind}`,
  async mongo(c) {
    const [r] = await c.fuente.agregar(c.base, 'catalog_products', [
      { $unwind: `$${kind}` },
      { $group: { _id: null, s: { $sum: que === 'conteo' ? 1 : `$${kind}.qty` } } },
    ]);
    return Number(r?.s ?? 0);
  },
  pg: (c) =>
    cifraPg(
      c.tx,
      sql`select ${que === 'conteo' ? sql`count(*)` : sql`coalesce(sum(qty), 0)`} as n from ${catalogProductLines}
          where business_id = ${c.businessId} and kind = ${kind}`,
    ),
});

/**
 * catálogo (productos vendibles con receta y empaque, listas de precios con renglones),
 * clientes, proveedores, descuentos y zonas de domicilio.
 *
 * El domicilio de una venta vive en `sales.delivery` (jsonb): lo copia el copiador de ventas.
 * Mongoose guardó el SKU en mayúsculas y los textos recortados: se copia lo que hay.
 */
export const copiadoresCatalogo: Copiador[] = [
  {
    nombre: 'catalog_products',
    alcance: 'empresa',
    coleccion: 'catalog_products',
    tabla: catalogProducts,
    sumas: ['salePrice', 'laborCost', 'packagingCost'],
    // Las dos listas (`recipe` y `packaging`) van a la misma tabla, distinguidas por `kind`.
    hijas: [{ tabla: catalogProductLines }],
    mapear: (doc, ctx) =>
      mapearConHijas(catalogProducts, doc, ctx, [
        { tabla: catalogProductLines, arreglo: 'recipe', fk: 'catalogProductId', posicion: 'position', etiqueta: 'receta', preparar: (i) => ({ ...i, kind: 'recipe' }) },
        { tabla: catalogProductLines, arreglo: 'packaging', fk: 'catalogProductId', posicion: 'position', etiqueta: 'empaque', preparar: (i) => ({ ...i, kind: 'packaging' }) },
      ]),
    verificaciones: (['recipe', 'packaging'] as const).flatMap((kind) => [lineasPorTipo(kind, 'conteo'), lineasPorTipo(kind, 'suma')]),
  },
  {
    nombre: 'price_lists',
    alcance: 'empresa',
    coleccion: 'price_lists',
    tabla: priceLists,
    sumas: ['discountPercent'],
    hijas: [{ tabla: priceListItems, arreglo: 'items', sumas: ['price', 'minQty'] }],
    mapear: (doc, ctx) =>
      mapearConHijas(priceLists, doc, ctx, [
        { tabla: priceListItems, arreglo: 'items', fk: 'priceListId', posicion: 'position', etiqueta: 'renglon-lista' },
      ]),
  },
  directo({ nombre: 'customers', alcance: 'empresa', coleccion: 'customers', tabla: customers, sumas: ['creditLimit'] }),
  directo({ nombre: 'suppliers', alcance: 'empresa', coleccion: 'suppliers', tabla: suppliers }),
  directo({ nombre: 'discounts', alcance: 'empresa', coleccion: 'discounts', tabla: discounts, sumas: ['value'] }),
  directo({ nombre: 'delivery_zones', alcance: 'empresa', coleccion: 'delivery_zones', tabla: deliveryZones, sumas: ['fee'] }),
];
