import { sql } from 'drizzle-orm';
import { PRODUCTION_COUNTER_KEY, PRODUCTION_ORDER_PREFIX } from '../../../modules/production/domain/production.constants';
import { productionOrders } from '../../../modules/production/infrastructure/postgres/production.schema';
import { restaurantOrders } from '../../../modules/restaurant/infrastructure/postgres/restaurant.schema';
import { salesCounters } from '../../../modules/sales/infrastructure/postgres/sales.schema';
import { filaDirecta, idComoTexto } from '../mapeo';
import {
  contadoresMongo,
  idContador,
  mayorLegibleMongo,
  mayorLegiblePg,
  subirContador,
  verificacionesDeContadores,
} from './apoyo';
import type { ContextoVerificacion, Copiador, Documento } from '../tipos';

/** Clave del consecutivo de comandas (`RestaurantService.nextNumber`): CMD-n. */
const CLAVE_COMANDA = 'restaurant_order';
const PREFIJO_COMANDA = 'CMD';

/** Los dos contadores de esta tanda que viven en `counters` con clave fija. */
const CONTADORES = [
  { clave: PRODUCTION_COUNTER_KEY, prefijo: PRODUCTION_ORDER_PREFIX, coleccion: 'production_orders', tabla: productionOrders },
  { clave: CLAVE_COMANDA, prefijo: PREFIJO_COMANDA, coleccion: 'restaurant_orders', tabla: restaurantOrders },
] as const;

const FILTRO: Documento = { _id: { $in: CONTADORES.map((c) => c.clave) } };
const FILTRO_PG = sql`${salesCounters.clave} in (${sql.join(
  CONTADORES.map((c) => sql`${c.clave}`),
  sql`, `,
)})`;

/** `seq` efectivo en Mongo: `greatest(contador, mayor n emitido)` (el índice único de `number` obliga a pasar el mayor). */
async function esperados(c: ContextoVerificacion): Promise<Map<string, number>> {
  const m = await contadoresMongo(c, FILTRO);
  for (const x of CONTADORES) {
    const mayor = await mayorLegibleMongo(c, x.coleccion, x.prefijo);
    if (mayor > 0) m.set(x.clave, Math.max(m.get(x.clave) ?? 0, mayor));
  }
  return m;
}

/**
 * Consecutivos de órdenes de producción (OP-n) y comandas (CMD-n): `counters` de
 * Mongo → `sales_counters` (el `ContadorService` de ventas que usan los dos módulos).
 * Va DESPUÉS de copiar las órdenes y las comandas: sube cada contador al mayor
 * número copiado. Las claves de ventas y compras (`sale:*`, `purchase_order`…) no son de aquí.
 */
export const copiadoresContadoresResto: Copiador[] = [
  {
    nombre: 'contadores_produccion_restaurante',
    alcance: 'empresa',
    coleccion: 'counters',
    filtro: FILTRO,
    filtroPg: FILTRO_PG,
    clavePg: salesCounters.clave,
    tabla: salesCounters,
    mapear(doc, ctx) {
      const clave = idComoTexto(doc._id) ?? '';
      const { fila, problemas } = filaDirecta(salesCounters, doc, ctx, {
        fijas: { id: idContador(ctx.businessId ?? '', clave), clave },
      });
      return { filas: [{ tabla: salesCounters, fila }], problemas };
    },
    alConflicto: () => ({ seq: sql`greatest(${salesCounters.seq}, excluded.seq)` }),
    async despues(tx, ctx) {
      const empresa = ctx.businessId!;
      for (const x of CONTADORES) {
        await subirContador(tx, empresa, x.clave, mayorLegiblePg(x.tabla, x.tabla, x.prefijo, empresa));
      }
    },
    verificaciones: verificacionesDeContadores(esperados, FILTRO_PG),
  },
];
