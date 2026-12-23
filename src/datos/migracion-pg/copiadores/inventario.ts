import {
  productCategories,
  products,
  stockItems,
  stockLots,
  stockMovements,
} from '../../../modules/inventory/infrastructure/postgres/inventory.schema';
import { directo } from '../definir';
import type { Copiador } from '../tipos';

/**
 * Inventario. `stock_lots` y `stock_movements` llevan `seq` (identidad): Postgres la
 * llena en el orden de inserción, que es el de `_id`, así FEFO y kardex conservan su orden.
 */
export const copiadoresInventario: Copiador[] = [
  directo({ nombre: 'product_categories', alcance: 'empresa', coleccion: 'product_categories', tabla: productCategories }),
  directo({ nombre: 'products', alcance: 'empresa', coleccion: 'products', tabla: products, sumas: ['cost', 'minStock', 'salePrice'] }),
  directo({ nombre: 'stock_items', alcance: 'empresa', coleccion: 'stock_items', tabla: stockItems, sumas: ['qty'] }),
  directo({ nombre: 'stock_lots', alcance: 'empresa', coleccion: 'stock_lots', tabla: stockLots, sumas: ['qty', 'initialQty'] }),
  directo({ nombre: 'stock_movements', alcance: 'empresa', coleccion: 'stock_movements', tabla: stockMovements, sumas: ['delta', 'balanceAfter'] }),
];
