import type {
  CardFranchise,
  CardType,
  DiscountType,
  PaymentChannel,
  PaymentMethod,
  SaleStatus,
} from './sales.constants';
import type { DeliveryStatus, OrderType } from '../../delivery/domain/delivery.constants';
import type { SaleTaxKind } from '../../core-tax/domain/sale-tax';
import type { PlatformCode } from './platform-orders';
import type { DocumentoFiscalVenta } from './documento-fiscal';
import type { IvaType } from '../../catalog/domain/catalog.constants';

/**
 * Venta en tipos planos (sin Mongoose ni ObjectId): las referencias a otros
 * documentos viajan como cadena. Montos en COP entero. Lo que la base añade
 * (`id`, fechas) viene en `VentaData`; lo que se guarda al crear, en `NuevaVenta`.
 */

export interface LoteConsumidoData {
  lotId?: string;
  qty: number;
  unitCost: number;
}

export interface LineaVentaData {
  /** Producto de catálogo vendido (lo que ve el cliente en el recibo). */
  productId: string;
  sku: string;
  name: string;
  unit: string;
  qty: number;

  /** Precio unitario al momento de la venta (siempre del servidor). */
  unitPrice: number;

  /** Bruto de la línea: qty × unitPrice, antes de descuento. */
  lineTotal: number;

  /** Descuento aplicado a esta línea (0 si ninguno). Neto = lineTotal − esto. */
  discountAmount: number;

  /** Nombre del descuento aplicado (snapshot para el recibo). */
  discountName?: string;

  /**
   * Tarifa de IVA aplicada a la línea (0/5/19). El precio ya la incluye.
   * En una línea con INC es 0: el INC no es IVA (ver `taxKind`/`taxRate`).
   */
  ivaRate: number;

  /**
   * Qué impuesto lleva `taxAmount`: IVA (2408), INC de restaurante (2495) o
   * ninguno (no responsable). Las ventas anteriores a este campo eran IVA.
   */
  taxKind: SaleTaxKind;

  /** Tarifa del impuesto de la línea, sea IVA o INC (19, 8, 0…). */
  taxRate: number;

  /**
   * Tratamiento de IVA del producto congelado al vender: `gravado`, `exento`
   * (0 % con base reportable: tributo 01 al 0 % en la factura) o `excluido`
   * (sin tributo). Solo en líneas con IVA. Las ventas anteriores no lo tienen.
   */
  taxTreatment?: IvaType;

  /** Base gravable de la línea (neto sin impuesto), para la factura electrónica. */
  taxBase: number;

  /** Impuesto de la línea (IVA o INC, incluido en el precio). */
  taxAmount: number;

  /**
   * INC de bolsas plásticas por unidad (art. 512-15 ET), en pesos. Solo en la
   * línea del producto «Bolsa plástica» y si la empresa activó el impuesto.
   * Va APARTE del valor de la bolsa (`lineTotal`, con su propio impuesto) y
   * no lo toca ningún descuento: es un valor fijo por bolsa entregada.
   */
  bagTaxUnit?: number;

  /** INC de bolsas de la línea: qty × `bagTaxUnit`, en pesos. */
  bagTax?: number;

  /** Vestigial: la trazabilidad de lotes vive ahora en `components`. */
  consumedLots: LoteConsumidoData[];
}

export interface ComponenteVentaData {
  /** Ítem de inventario descontado. */
  productId: string;
  sku: string;
  name: string;
  unit: string;

  /** Cantidad total descontada del inventario. */
  qty: number;

  /** Costo real de lo consumido (Σ qty × unitCost de los lotes). */
  cost: number;
  consumedLots: LoteConsumidoData[];
}

export interface EmpaqueVentaData {
  productId: string;
  name: string;
  qty: number;
}

export interface DescuentoVentaData {
  type: DiscountType;

  /** Valor pedido: pesos (amount) o porcentaje (percent). */
  value: number;

  /** Monto de descuento efectivamente aplicado (en pesos). */
  amount: number;
}

export interface PagoVentaData {
  method: PaymentMethod;

  /** Monto recibido (efectivo). */
  received?: number;
  change?: number;

  /** Canal digital (ítem 6.4). */
  channel?: PaymentChannel;
  cardType?: CardType;
  franchise?: CardFranchise;

  /** Aprobación del datáfono, últimos 4 o número de la billetera. */
  reference?: string;
}

export interface ParteDePagoData {
  method: PaymentMethod;
  amount: number;

  /** Canal digital (ítem 6.4). */
  channel?: PaymentChannel;
  cardType?: CardType;
  franchise?: CardFranchise;

  /** Aprobación del datáfono, últimos 4 o número de la billetera. */
  reference?: string;
}

export interface ClienteVentaData {
  name?: string;

  /** Cédula / NIT del cliente. */
  idNumber?: string;
  phone?: string;
  email?: string;
  // Datos fiscales del adquiriente, copiados de la ficha del cliente al vender
  // (código DIAN del tipo de documento, DV, persona, responsabilidades…).
  docType?: string;
  nitDv?: string;
  tipoPersona?: string;
  responsabilidades?: string[];
  regimen?: string;
  municipioDane?: string;
  address?: string;
  emailFacturacion?: string;
}

export interface VendedorVentaData {
  employeeId?: string;
  name: string;
}

export interface DomicilioVentaData {
  zoneId?: string;
  zoneName?: string;
  address: string;
  phone?: string;

  /** "Apartamento 302, timbre dañado, llamar al llegar." */
  notes?: string;

  /** Quién lo llevó. Texto libre: casi siempre es un nombre de pila. */
  courier?: string;

  /**
   * En qué va la entrega. Es logística, no dinero: la venta ya ocurrió y la
   * plata ya entró. Un domicilio que se cae se resuelve con una devolución, no
   * cambiándole el estado a la venta.
   */
  status: DeliveryStatus;

  /** Cuándo salió con el repartidor. */
  dispatchedAt?: Date;

  /** Cuándo llegó. De aquí sale cuánto se demoró de verdad cada entrega. */
  deliveredAt?: Date;

  /** Por qué no se pudo entregar. Obligatorio al marcar fallido. */
  failureReason?: string;
}

export interface PlataformaVentaData {
  code: PlatformCode;

  /** Código del pedido en la plataforma. */
  externalId: string;

  /** Fecha del pedido según el portal (YYYY-MM-DD). El asiento lleva esa fecha si es del mes en curso (ver accountingDate). */
  orderedAt?: string;

  /** Fecha contable del asiento de la venta (YYYY-MM-DD); base del orden de las liquidaciones. */
  accountingDate?: string;

  /** Comisión que el portal informó; la real se reconoce al liquidar. */
  commissionEstimate?: number;

  /** Liquidación que cobró este pedido. Sin ella, la plataforma todavía lo debe. */
  settlementId?: string;
}

export interface VentaData {
  id: string;
  /** Alias legado de `id`: el contrato HTTP y otros módulos aún leen `_id`. */
  _id: string;
  /** Consecutivo por sede, ej. "FV-000123". */
  saleNumber: string;
  sedeId: string;
  cashierId: string;
  cashierEmail: string;

  /** Nombre del cajero al momento de la venta (encabezado de factura). */
  cashierName?: string;

  /**
   * Quién vendió, si no fue quien cobró. Vacío en las ventas viejas y cuando
   * el mismo cajero atendió: en ese caso el vendedor es `cashierName`.
   */
  seller?: VendedorVentaData;
  status: SaleStatus;
  lines: LineaVentaData[];

  /** Salidas de inventario que originó la venta (para stock y costo). */
  components: ComponenteVentaData[];

  /**
   * Con qué empaque salió. Vacío en las ventas anteriores a esta versión y en
   * las que salieron sin empaque, que son cosas distintas pero se parecen: por
   * eso la sugerencia solo aprende de ventas con `packagingExplicit`.
   */
  packaging: EmpaqueVentaData[];

  /**
   * Quien cobró decidió el empaque a mano en esta venta (aunque fuera para
   * dejarla sin ninguno). Distingue "salió sin empaque" de "esta venta es de
   * antes de que se pudiera elegir", que es justo lo que no se puede deducir
   * de una lista vacía.
   */
  packagingExplicit: boolean;
  subtotal: number;

  /** Descuento aplicado (opcional). */
  discount?: DescuentoVentaData;

  /** Monto total de descuento (0 si no hubo). */
  discountTotal: number;

  /** Base gravable total (Σ bases de línea sin IVA). */
  taxableBase: number;

  /** Impuesto total, IVA + INC (incluido en los precios). El desglose va por línea (`taxKind`). */
  taxTotal: number;

  /**
   * Lo que paga el cliente por los productos: Σ líneas netas de descuento
   * (con su IVA/INC incluido) + el INC de bolsas (`bagTaxTotal`). Sin propina
   * ni domicilio.
   */
  total: number;

  /**
   * INC de bolsas plásticas de la venta (art. 512-15 ET, cuenta 249510): Σ
   * `lines.bagTax`. Está dentro de `total` pero fuera de `taxableBase` y de
   * `taxTotal`, que son el IVA/INC ad valorem de las líneas.
   */
  bagTaxTotal: number;

  /**
   * Propina (voluntaria, restaurante). NO es venta ni base gravable: se cobra
   * encima del total y se entrega al personal. El monto a pagar = total + tip.
   */
  tip: number;

  /** Cómo salió el pedido: mostrador, mesa, para llevar o domicilio. */
  orderType: OrderType;

  /**
   * Cobro del domicilio, CON su impuesto incluido. Se cobra encima del total
   * y va en su propio campo, no como una línea: el monto a pagar = total + tip
   * + deliveryFee.
   *
   * Desde oct-2026 lleva el mismo impuesto que la comida de la venta (ver
   * `deliveryTaxKind`): la base del INC es el «precio total de consumo… y
   * demás valores adicionales» sin desagregar salvo la propina (arts. 512-1
   * num. 3 y 512-9 ET), y el domicilio es un valor adicional del expendio
   * (Oficio DIAN 664 (904106) de 2022). Las ventas anteriores lo llevaron sin
   * impuesto (no tienen `deliveryTaxKind`) y así quedan: el libro no se
   * reescribe.
   *
   * A diferencia de la propina, es ingreso del negocio y va al libro contable.
   */
  deliveryFee: number;

  /** Impuesto del domicilio: INC, IVA (franquicia) o ninguno. Vacío en ventas viejas. */
  deliveryTaxKind?: SaleTaxKind;

  /** Tarifa del impuesto del domicilio (8, 19 o 0). */
  deliveryTaxRate?: number;

  /** Base del domicilio: `deliveryFee − deliveryTax`. */
  deliveryTaxBase?: number;

  /** Impuesto incluido en `deliveryFee` (2495 si es INC, 2408 si es IVA). */
  deliveryTax?: number;

  /** A dónde se lleva y quién lo lleva. Solo en `orderType: 'domicilio'`. */
  delivery?: DomicilioVentaData;

  /**
   * Medio de pago. En un cobro mixto es el medio que más cubrió (lo que leen
   * los módulos que solo conocen un medio, como la factura electrónica), y
   * `received`/`change` son el efectivo entregado y su vuelto.
   */
  payment: PagoVentaData;

  /**
   * Reparto del cobro mixto, una parte por medio. Vacío en las ventas de un
   * solo medio (y en las de antes del ítem 6.9): ahí `payment.method` cubrió
   * todo. Léelo con `salePartsOf` (domain/sale-payments.ts), no a mano.
   */
  payments?: ParteDePagoData[];

  /** Datos del cliente para la factura (opcional). */
  customer?: ClienteVentaData;

  /**
   * Cliente REGISTRADO de la venta (Fase 6C): el tercero del saldo a favor que
   * deja una devolución o rebaja, y quien gasta el suyo con `saldo_favor`.
   * Las ventas de antes no lo tienen.
   */
  customerId?: string;

  /** Turno de caja; se llenará cuando exista el módulo de Caja. */
  cajaSessionId?: string;

  /** Cuenta abierta que originó la venta (si se liquidó una cuenta). */
  orderId?: string;

  /**
   * Venta cobrada sin internet y registrada al sincronizar (ítem 6.3): el UUID
   * que le puso el terminal. Único: reenviar la misma venta no la duplica.
   */
  offlineId?: string;

  /**
   * Cuándo se cobró de verdad, si fue offline. `createdAt` es cuándo llegó al
   * servidor; el asiento usa esta fecha.
   */
  soldAt?: Date;

  /**
   * Venta offline cuyo turno de reserva ya estaba cerrado y entró al abierto a
   * pedido: el turno donde de verdad se contó el efectivo.
   */
  offlineTurnoOrigenId?: string;

  /**
   * Venta offline registrada «con lo cobrado» por quien autoriza anulaciones
   * (TOTAL_DISTINTO, SIN_STOCK, PRODUCTO_INACTIVO). `faltantes` es lo que se
   * vendió sin estar en el inventario registrado, costeado al último costo
   * (6135 contra la puente 143595). Queda `pendiente` hasta que se regulariza
   * sacando ese stock cuando entra (`regularizado`, con su costo real).
   */
  offlineOverride?: {
    byUserId: string;
    byEmail?: string;
    at: Date;
    faltantes: {
      productId: string;
      qty: number;
      unitCost?: number;
      cost?: number;
      /**
       * `consumiendo`: se está sacando el stock (un reintento no lo vuelve a
       * sacar); `asiento_pendiente`: salió el stock y falta el asiento;
       * `anulado`: la venta se anuló antes de regularizar.
       */
      status?: 'pendiente' | 'consumiendo' | 'asiento_pendiente' | 'regularizado' | 'anulado';
      realCost?: number;
      regularizadoAt?: Date;
      regularizadoPor?: string;
    }[];
    regularizandoAt?: Date;
  };

  /**
   * Si el pedido vino de una plataforma de domicilio. Con él, `payment.method`
   * es `platform`: el cobro es una cuenta por cobrar a la plataforma.
   */
  platform?: PlataformaVentaData;

  /**
   * Documento fiscal pedido al cobrar (POS anónimo, POS con datos o FEV) y cómo
   * quedó. Vacío en las ventas que no lo pidieron (todas las de antes de la
   * Fase 7). El estado DIAN real vive en `electronic_documents`. Ver
   * `domain/documento-fiscal.ts`.
   */
  documentoFiscal?: DocumentoFiscalVenta;

  /**
   * Nota crédito (FEV) o de ajuste (POS) con la que se anuló la venta (Fase 6B),
   * o por qué no la lleva. Ver `NotaFiscalOperacion`.
   */
  notaAnulacion?: Record<string, unknown>;

  createdAt?: Date;
  updatedAt?: Date;
}

/** La sede de una venta como la muestra el contrato HTTP (lo que traía el `populate`). */
export interface SedeRefData {
  _id: string;
  code: string;
  name: string;
}

/** Una venta con su sede resuelta en `sedeId` (`getOrFail`, listados y detalle). */
export type VentaConSede = Omit<VentaData, 'sedeId'> & { sedeId: SedeRefData };

/** Una venta con o sin su sede resuelta: lo que reciben los pasos que solo leen la venta. */
export type VentaLeida = VentaData | VentaConSede;
