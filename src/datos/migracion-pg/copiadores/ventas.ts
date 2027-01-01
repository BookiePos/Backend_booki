import { sql } from 'drizzle-orm';
import {
  notasSinReferencia,
  notasSinReferenciaAsignaciones,
  offlineConflicts,
  offlineReservations,
  offlineSaleClaims,
  platformSettlements,
  saldoFavorClientes,
  saldoFavorMovimientos,
  saleComponentLots,
  saleComponents,
  saleFaltantes,
  saleLines,
  saleReturns,
  sales,
  salesOrders,
} from '../../../modules/sales/infrastructure/postgres/sales.schema';
import { directo } from '../definir';
import { filaDirecta, idDeterminista } from '../mapeo';
import type { ContextoMapeo, Copiador, Documento, ResultadoMapeo, Verificacion } from '../tipos';
import { cifraPg, filasHijas, sub, sumaMongo } from './comun';
import { contadorDeVentas, numeroEnTexto, siguienteConsecutivo, type OrigenConsecutivo } from './consecutivos';

/**
 * sales: ventas (con líneas, componentes, lotes consumidos y faltantes offline), devoluciones,
 * cuentas abiertas, liquidaciones de plataforma, saldo a favor, notas sin referencia, series y
 * candados offline, y los contadores `sale:*`, `order:*`, `sale-offline:*` e `idem:*` de `counters`.
 *
 * Los subobjetos que la tabla aplana en columnas (`platform`, `documentoFiscal`,
 * `offlineOverride`) se aplanan igual que lo hace `VentaPgRepository.crear`; el resto
 * (`seller`, `discount`, `payment`, `payments`, `customer`, `delivery`, `packaging`) va en
 * `jsonb` tal cual, sin tocar un solo importe.
 */

/** Aplana `platform`, `documentoFiscal` y `offlineOverride` en las columnas de `sales`. */
function aplanarVenta(doc: Documento): Documento {
  const plano: Documento = { ...doc };
  const p = sub(doc.platform);
  if (p) {
    Object.assign(plano, {
      platformCode: p.code,
      platformExternalId: p.externalId,
      platformOrderedAt: p.orderedAt,
      platformAccountingDate: p.accountingDate,
      platformCommissionEstimate: p.commissionEstimate,
      platformSettlementId: p.settlementId,
    });
  }
  const d = sub(doc.documentoFiscal);
  if (d) {
    Object.assign(plano, {
      documentoFiscalSolicitado: d.solicitado,
      documentoFiscalEstado: d.estado,
      documentoFiscalDocumentoId: d.documentoId,
      documentoFiscalTipo: d.tipo,
      documentoFiscalFullNumber: d.fullNumber,
      documentoFiscalCude: d.cude,
      documentoFiscalQrUrl: d.qrUrl,
      documentoFiscalDianStatus: d.dianStatus,
      documentoFiscalError: d.error,
    });
  }
  const o = sub(doc.offlineOverride);
  if (o) {
    Object.assign(plano, {
      offlineOverrideByUserId: o.byUserId,
      offlineOverrideByEmail: o.byEmail,
      offlineOverrideAt: o.at,
      offlineOverrideRegularizandoAt: o.regularizandoAt,
    });
  }
  // El repositorio escribe `status: 'pendiente'` si el domicilio no trae estado.
  const dom = sub(doc.delivery);
  if (dom) plano.delivery = { ...dom, status: dom.status ?? 'pendiente' };
  return plano;
}

/** Venta de Mongo → cabecera + líneas + componentes + lotes de los componentes + faltantes offline. */
function mapearVenta(doc: Documento, ctx: ContextoMapeo): ResultadoMapeo {
  const cab = filaDirecta(sales, aplanarVenta(doc), ctx, { aparte: ['lines', 'components', 'platform', 'documentoFiscal', 'offlineOverride'] });
  const problemas = [...cab.problemas];
  const idVenta = typeof cab.fila.id === 'string' ? cab.fila.id : '';
  const filas: ResultadoMapeo['filas'] = [{ tabla: sales, fila: cab.fila }];

  const lineas = filasHijas(doc, idVenta, ctx, [
    { tabla: saleLines, arreglo: 'lines', fk: 'saleId', posicion: 'position', etiqueta: 'linea-venta' },
  ]);
  filas.push(...lineas.filas);
  problemas.push(...lineas.problemas);

  const componentes = Array.isArray(doc.components) ? doc.components : [];
  componentes.forEach((crudo, i) => {
    const c = sub(crudo);
    if (!c) {
      problemas.push(`components[${i}]: se esperaba un objeto`);
      return;
    }
    const idComp = idDeterminista('componente-venta', idVenta, String(i));
    const r = filaDirecta(saleComponents, { ...c, _id: undefined }, ctx, { aparte: ['consumedLots'], fijas: { id: idComp, saleId: idVenta, position: i } });
    problemas.push(...r.problemas.map((p) => `components[${i}]: ${p}`));
    filas.push({ tabla: saleComponents, fila: r.fila });
    const lotes = filasHijas(c, idComp, ctx, [
      { tabla: saleComponentLots, arreglo: 'consumedLots', fk: 'componentId', posicion: 'position', etiqueta: 'lote-componente', preparar: (l) => ({ ...l, saleId: idVenta }) },
    ]);
    filas.push(...lotes.filas);
    problemas.push(...lotes.problemas.map((p) => `components[${i}].${p}`));
  });

  const faltantes = filasHijas(doc, idVenta, ctx, [
    { tabla: saleFaltantes, arreglo: 'offlineOverride.faltantes', fk: 'saleId', posicion: 'position', etiqueta: 'faltante-venta' },
  ]);
  filas.push(...faltantes.filas);
  problemas.push(...faltantes.problemas);
  return { filas, problemas };
}

/** Lotes consumidos por los componentes (anidados dos niveles: se cuentan a mano). */
const lotesDeComponentes: Verificacion = {
  nombre: 'conteo de lotes de componentes',
  async mongo(c) {
    const [r] = await c.fuente.agregar(c.base, 'sales', [
      { $unwind: '$components' },
      { $group: { _id: null, s: { $sum: { $size: { $ifNull: ['$components.consumedLots', []] } } } } },
    ]);
    return Number(r?.s ?? 0);
  },
  pg: (c) => cifraPg(c.tx, sql`select count(*) as n from ${saleComponentLots} where business_id = ${c.businessId}`),
};

const sumaLotesDeComponentes: Verificacion = {
  nombre: 'suma de cantidades de lotes de componentes',
  async mongo(c) {
    const [r] = await c.fuente.agregar(c.base, 'sales', [
      { $unwind: '$components' },
      { $unwind: '$components.consumedLots' },
      { $group: { _id: null, s: { $sum: '$components.consumedLots.qty' } } },
    ]);
    return Number(r?.s ?? 0);
  },
  pg: (c) => cifraPg(c.tx, sql`select coalesce(sum(qty), 0) as n from ${saleComponentLots} where business_id = ${c.businessId}`),
};

/** Lo cobrado: Σ de las partes de pago (`payments[].amount`, en jsonb). */
const pagosDeVentas: Verificacion = {
  nombre: 'suma de partes de pago (payments)',
  async mongo(c) {
    const [r] = await c.fuente.agregar(c.base, 'sales', [
      { $unwind: '$payments' },
      { $group: { _id: null, s: { $sum: '$payments.amount' } } },
    ]);
    return Number(r?.s ?? 0);
  },
  pg: (c) =>
    cifraPg(
      c.tx,
      sql`select coalesce(sum((p->>'amount')::numeric), 0) as n
          from ${sales} s, jsonb_array_elements(coalesce(s.payments, '[]'::jsonb)) p where s.business_id = ${c.businessId}`,
    ),
};

/** Lo recibido en efectivo del pago único (`payment.received`, en jsonb). */
const recibidoDeVentas: Verificacion = {
  nombre: 'suma de payment.received',
  mongo: (c) => sumaMongo(c, 'sales', '$payment.received'),
  pg: (c) =>
    cifraPg(c.tx, sql`select coalesce(sum((s.payment->>'received')::numeric), 0) as n from ${sales} s where s.business_id = ${c.businessId}`),
};

/** Comisión estimada de plataforma: columna aplanada contra el subdocumento de Mongo. */
const comisionEstimada: Verificacion = {
  nombre: 'suma de platform.commissionEstimate',
  mongo: (c) => sumaMongo(c, 'sales', '$platform.commissionEstimate'),
  pg: (c) => cifraPg(c.tx, sql`select coalesce(sum(platform_commission_estimate), 0) as n from ${sales} where business_id = ${c.businessId}`),
};

// ── Consecutivos ─────────────────────────────────────────────────────────────

const ORIGEN_VENTAS: OrigenConsecutivo = {
  prefijoClave: 'sale:',
  porSede: true,
  coleccion: 'sales',
  campoSede: 'sedeId',
  tabla: sales,
  columnaSede: sales.sedeId,
  ...numeroEnTexto('saleNumber', sales.saleNumber, '^FV-([0-9]+)$'),
};
const ORIGEN_CUENTAS: OrigenConsecutivo = {
  prefijoClave: 'order:',
  porSede: true,
  coleccion: 'orders',
  campoSede: 'sedeId',
  tabla: salesOrders,
  columnaSede: salesOrders.sedeId,
  ...numeroEnTexto('orderNumber', salesOrders.orderNumber, '-C-([0-9]+)$'),
};
const ORIGEN_OFFLINE: OrigenConsecutivo = {
  prefijoClave: 'sale-offline:',
  porSede: true,
  coleccion: 'offline_reservations',
  campoSede: 'sedeId',
  tabla: offlineReservations,
  columnaSede: offlineReservations.sedeId,
  numeroMongo: { $toLong: '$to' },
  numeroPg: sql`${offlineReservations.to}::bigint`,
};

/** Cuentas: la línea sin `paidQty` empieza en 0 (default del esquema de Mongoose, como `conPagado`). */
function prepararCuenta(doc: Documento): Documento {
  if (!Array.isArray(doc.lines)) return doc;
  return { ...doc, lines: doc.lines.map((l) => (sub(l) ? { ...(l as Documento), paidQty: (l as Documento).paidQty ?? 0 } : l)) };
}

export const copiadoresVentas: Copiador[] = [
  {
    nombre: 'sales',
    alcance: 'empresa',
    coleccion: 'sales',
    tabla: sales,
    sumas: ['subtotal', 'discountTotal', 'taxableBase', 'taxTotal', 'total', 'bagTaxTotal', 'tip', 'deliveryFee', 'deliveryTax'],
    hijas: [
      { tabla: saleLines, arreglo: 'lines', sumas: ['qty', 'unitPrice', 'lineTotal', 'discountAmount', 'taxBase', 'taxAmount'] },
      { tabla: saleComponents, arreglo: 'components', sumas: ['qty', 'cost'] },
      { tabla: saleComponentLots },
      { tabla: saleFaltantes, arreglo: 'offlineOverride.faltantes', sumas: ['qty', 'cost'] },
    ],
    mapear: mapearVenta,
    verificaciones: [lotesDeComponentes, sumaLotesDeComponentes, pagosDeVentas, recibidoDeVentas, comisionEstimada],
  },
  directo({
    nombre: 'sale_returns',
    alcance: 'empresa',
    coleccion: 'sale_returns',
    tabla: saleReturns,
    sumas: ['refundTotal', 'refundTax', 'tipRefund', 'abonoCartera', 'aSaldoFavor'],
  }),
  directo({
    nombre: 'sales_orders',
    alcance: 'empresa',
    coleccion: 'orders',
    tabla: salesOrders,
    sumas: ['paymentSeq'],
    preparar: prepararCuenta,
  }),
  directo({
    nombre: 'platform_settlements',
    alcance: 'empresa',
    coleccion: 'platform_settlements',
    tabla: platformSettlements,
    sumas: ['gross', 'received', 'commission', 'commissionIva', 'retefuente', 'reteIca', 'reteIva', 'ajustePrecio'],
  }),
  directo({ nombre: 'saldo_favor_clientes', alcance: 'empresa', coleccion: 'saldo_favor_clientes', tabla: saldoFavorClientes, sumas: ['saldo'] }),
  directo({ nombre: 'saldo_favor_movimientos', alcance: 'empresa', coleccion: 'saldo_favor_movimientos', tabla: saldoFavorMovimientos, sumas: ['amount'] }),
  {
    nombre: 'notas_sin_referencia',
    alcance: 'empresa',
    coleccion: 'notas_sin_referencia',
    tabla: notasSinReferencia,
    sumas: ['amount', 'iva', 'inc', 'abonoCartera'],
    hijas: [{ tabla: notasSinReferenciaAsignaciones, arreglo: 'asignaciones', sumas: ['amount', 'tax'] }],
    mapear(doc, ctx) {
      const cab = filaDirecta(notasSinReferencia, doc, ctx, { aparte: ['asignaciones'] });
      const id = typeof cab.fila.id === 'string' ? cab.fila.id : '';
      const h = filasHijas(doc, id, ctx, [
        { tabla: notasSinReferenciaAsignaciones, arreglo: 'asignaciones', fk: 'notaId', posicion: 'position', etiqueta: 'asignacion-nota' },
      ]);
      return { filas: [{ tabla: notasSinReferencia, fila: cab.fila }, ...h.filas], problemas: [...cab.problemas, ...h.problemas] };
    },
  },
  directo({ nombre: 'offline_reservations', alcance: 'empresa', coleccion: 'offline_reservations', tabla: offlineReservations, sumas: ['from', 'to'] }),
  directo({ nombre: 'offline_sale_claims', alcance: 'empresa', coleccion: 'offline_sale_claims', tabla: offlineSaleClaims }),
  directo({ nombre: 'offline_conflicts', alcance: 'empresa', coleccion: 'offline_conflicts', tabla: offlineConflicts, sumas: ['expectedGrandTotal'] }),
  // Va después de ventas, cuentas y reservas: sube cada contador al mayor consecutivo copiado.
  contadorDeVentas({
    nombre: 'sales_counters',
    regex: '^(sale|sale-offline|order|idem):',
    bumps: [ORIGEN_VENTAS, ORIGEN_CUENTAS, ORIGEN_OFFLINE],
    verificaciones: [
      siguienteConsecutivo({ ...ORIGEN_VENTAS, nombre: 'siguiente consecutivo FV-n (por sede)' }),
      siguienteConsecutivo({ ...ORIGEN_CUENTAS, nombre: 'siguiente consecutivo de cuentas (por sede)' }),
      siguienteConsecutivo({ ...ORIGEN_OFFLINE, nombre: 'siguiente consecutivo offline (por sede)' }),
    ],
  }),
];
