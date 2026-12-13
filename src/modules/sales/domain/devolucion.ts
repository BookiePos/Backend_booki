import type { RefundMethod, RestockMode, ReturnReason } from './sale-return';

/** Devolución o rebaja posterior de una venta, en tipos planos. Montos en COP entero. */

export interface LineaDevolucionData {
  productId: string;

  /** Snapshot legible: el catálogo puede cambiar después. */
  sku: string;
  name: string;
  qty: number;

  /** Lo que se le devolvió por esta línea, con IVA incluido. */
  refund: number;

  /** Parte de ese reembolso que es IVA. */
  refundTax: number;
}

export interface ComponenteDevolucionData {
  productId: string;
  qty: number;
  cogs: number;
}

export interface DevolucionData {
  id: string;
  /** Alias legado de `id`: el contrato HTTP y otros módulos aún leen `_id`. */
  _id: string;
  saleId: string;

  /** Número de la venta, copiado para poder buscar sin cruzar colecciones. */
  saleNumber: string;
  sedeId: string;
  lines: LineaDevolucionData[];
  components: ComponenteDevolucionData[];

  /**
   * Devolución (vuelve mercancía) o rebaja posterior (Fase 6C: se reconoce un
   * menor valor sin que vuelva nada). Sin el campo es una devolución. La
   * rebaja lleva sus líneas con `qty` 0, sin componentes ni destino, y
   * comparte con la devolución los pasos (cartera, nota, caja y libro), el
   * turno, la idempotencia y el bloqueo de la anulación.
   */
  kind?: 'devolucion' | 'rebaja';

  /** Concepto de la nota de la rebaja (3, 4, 5 o 6). Solo en la rebaja. */
  concepto?: '3' | '4' | '5' | '6';
  reason: ReturnReason;

  /**
   * Qué se hizo con la mercancía. `inventory` la devuelve al estante;
   * `waste` la registra como merma, porque volvió pero ya no se puede vender.
   */
  restock: RestockMode;

  /**
   * Si la merma alcanzó a registrarse. Solo importa cuando `restock` es
   * `waste`: la mercancía vuelve al inventario y se da de baja en un segundo
   * paso, y si ese paso falla queda existencia de más, visible y corregible.
   */
  wasteRecorded: boolean;
  refundMethod: RefundMethod;

  /** Lo que se le devolvió al cliente en total, con IVA. */
  refundTotal: number;

  /** IVA contenido en ese reembolso (para reversarlo en el libro). */
  refundTax: number;

  /**
   * Propina devuelta, APARTE de `refundTotal` (decisión 4 del dueño): en
   * proporción a lo devuelto, con redondeo acumulado. Sale de la 2380 y se
   * devuelve por el mismo medio que el resto.
   */
  tipRefund: number;
  note?: string;

  /**
   * Llave idempotente del cliente (Fase 6B): reintentar la misma devolución
   * devuelve este registro y su nota, no otra devolución.
   */
  idempotencyKey?: string;

  /**
   * Cliente efectivo de la devolución (el de la venta o el indicado al
   * registrarla): a quien se le abona el saldo a favor. Se guarda para que
   * completar una devolución a medias no dependa de volver a enviarlo.
   */
  customerId?: string;

  /**
   * Pasos de la devolución (D1). Nace `en_curso` y pasa a `completa` cuando
   * stock, caja y libro quedaron. `pendiente_caja` (N6): solo falta la salida
   * de efectivo, que el barrido no anota; la completa el cajero con
   * `POST /sales/returns/:id/completar`. Las devoluciones de antes no lo tienen: se
   * tratan como completas y un reintento no las vuelve a mover.
   */
  estado?: 'en_curso' | 'pendiente_caja' | 'completa';

  /**
   * Turno de quien la está completando (N1): mientras no venza, otra petición
   * con la misma llave responde 409 en vez de mover stock y caja otra vez.
   */
  procesandoHasta?: Date | null;

  /** La cartera del fiado y la nota fiscal ya quedaron. */
  carteraHecha?: boolean;

  /** La mercancía volvió al inventario (y la merma, si aplica, se intentó). */
  stockHecho?: boolean;

  /** La salida de efectivo quedó en la caja (o no había efectivo que sacar). */
  cajaHecha?: boolean;

  /** El asiento de la devolución quedó en el libro. */
  asientoHecho?: boolean;

  /**
   * Parte del reembolso que bajó la cuenta por cobrar de la venta fiada en vez
   * de devolverse en plata (Cr 1305 en el asiento).
   */
  abonoCartera: number;

  /**
   * Parte de lo reconocido que vuelve al saldo a favor del cliente porque la
   * venta se pagó con `saldo_favor` (Fase 6C): Cr 2805, nunca efectivo.
   */
  aSaldoFavor: number;

  /** Nota crédito / de ajuste de la devolución, o por qué no la lleva (`NotaFiscalOperacion`). */
  notaFiscal?: Record<string, unknown>;
  userId: string;
  userEmail: string;

  createdAt?: Date;
  updatedAt?: Date;
}

