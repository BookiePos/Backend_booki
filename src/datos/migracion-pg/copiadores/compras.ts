import {
  purchaseOrderLines,
  purchaseOrderReceipts,
  purchaseOrders,
} from '../../../modules/purchasing/infrastructure/postgres/purchasing.schema';
import type { Copiador } from '../tipos';
import { mapearConHijas } from './comun';
import { contadorDeVentas, numeroEnTexto, siguienteConsecutivo, type OrigenConsecutivo } from './consecutivos';

/** Clave del consecutivo de órdenes de compra (uno por empresa): la de `PurchasingService`. */
const CONTADOR_OC = 'purchase_order';

const ORIGEN_OC: OrigenConsecutivo = {
  prefijoClave: CONTADOR_OC,
  porSede: false,
  coleccion: 'purchase_orders',
  tabla: purchaseOrders,
  columnaSede: purchaseOrders.sedeId,
  ...numeroEnTexto('number', purchaseOrders.number, '^OC-([0-9]+)$'),
};

/** purchasing: órdenes de compra con renglones y recepciones, y su consecutivo `purchase_order`. */
export const copiadoresCompras: Copiador[] = [
  {
    nombre: 'purchase_orders',
    alcance: 'empresa',
    coleccion: 'purchase_orders',
    tabla: purchaseOrders,
    sumas: ['subtotal', 'taxAmount', 'total'],
    hijas: [
      { tabla: purchaseOrderLines, arreglo: 'lines', sumas: ['qty', 'qtyReceived', 'unitCost', 'subtotal', 'taxAmount'] },
      { tabla: purchaseOrderReceipts, arreglo: 'receipts' },
    ],
    mapear: (doc, ctx) =>
      mapearConHijas(purchaseOrders, doc, ctx, [
        { tabla: purchaseOrderLines, arreglo: 'lines', fk: 'orderId', posicion: 'lineIndex', etiqueta: 'renglon-oc' },
        // La recepción conserva el `_id` de su subdocumento (así la nombra el repositorio).
        { tabla: purchaseOrderReceipts, arreglo: 'receipts', fk: 'orderId', etiqueta: 'recepcion-oc', idPropio: true },
      ]),
  },
  contadorDeVentas({
    nombre: 'purchase_counter',
    regex: `^${CONTADOR_OC}$`,
    bumps: [ORIGEN_OC],
    verificaciones: [siguienteConsecutivo({ ...ORIGEN_OC, nombre: 'siguiente consecutivo OC-n' })],
  }),
];
