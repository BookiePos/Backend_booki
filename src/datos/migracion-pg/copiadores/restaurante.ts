import {
  restaurantOrderItems as I,
  restaurantOrders as C,
  restaurantTables,
} from '../../../modules/restaurant/infrastructure/postgres/restaurant.schema';
import { directo } from '../definir';
import { filaDirecta, idComoTexto, idDeterminista } from '../mapeo';
import type { ContextoMapeo, Copiador, Documento, ResultadoMapeo } from '../tipos';

/**
 * Comanda (con `items` embebido) → cabecera + ítems, como `ComandaPgRepository`:
 * el id del ítem es el `_id` del subdocumento (lo usa `quitarItem`); el orden de los
 * ítems lo da `seq`, que se llena en el orden del arreglo.
 */
function mapearComanda(doc: Documento, ctx: ContextoMapeo): ResultadoMapeo {
  const cab = filaDirecta(C, doc, ctx, { aparte: ['items'] });
  const problemas = [...cab.problemas];
  const idComanda = typeof cab.fila.id === 'string' ? cab.fila.id : '';
  const filas: ResultadoMapeo['filas'] = [{ tabla: C, fila: cab.fila }];
  const items = Array.isArray(doc.items) ? (doc.items as Documento[]) : [];
  items.forEach((it, i) => {
    const id = idComoTexto(it._id) ?? idDeterminista('item-comanda', idComanda, String(i));
    const r = filaDirecta(I, { ...it, _id: undefined }, ctx, { fijas: { id, orderId: idComanda } });
    problemas.push(...r.problemas.map((p) => `ítem ${i}: ${p}`));
    filas.push({ tabla: I, fila: r.fila });
  });
  return { filas, problemas };
}

/** Restaurante: mesas y comandas. El contador `restaurant_order` (CMD-n) va en `contadores-resto.ts`. */
export const copiadoresRestaurante: Copiador[] = [
  directo({ nombre: 'restaurant_tables', alcance: 'empresa', coleccion: 'restaurant_tables', tabla: restaurantTables, sumas: ['seats'] }),
  {
    nombre: 'restaurant_orders',
    alcance: 'empresa',
    coleccion: 'restaurant_orders',
    tabla: C,
    sumas: ['subtotal', 'incAmount', 'tipAmount', 'total', 'guests'],
    hijas: [{ tabla: I, arreglo: 'items', sumas: ['qty', 'unitPrice'] }],
    mapear: mapearComanda,
  },
];
