import { bomRecipes, productionOrders } from '../../../modules/production/infrastructure/postgres/production.schema';
import { directo } from '../definir';
import type { Copiador } from '../tipos';

/**
 * Producción: recetas de lote y órdenes. Insumos (`lines`) van en `jsonb` tal cual,
 * con las referencias como cadena hex (lo que escribe `OrdenProduccionPgRepository`).
 * El contador `production_order` (OP-n) se copia en `contadores-resto.ts`, después.
 */
export const copiadoresProduccion: Copiador[] = [
  directo({
    nombre: 'bom_recipes',
    alcance: 'empresa',
    coleccion: 'bom_recipes',
    tabla: bomRecipes,
    sumas: ['outputQty', 'extraCost', 'packagingCost'],
  }),
  directo({
    nombre: 'production_orders',
    alcance: 'empresa',
    coleccion: 'production_orders',
    tabla: productionOrders,
    sumas: ['plannedQty', 'producedQty', 'extraCost', 'packagingCost', 'materialsCost', 'totalCost', 'unitCost'],
  }),
];
