import type { VentaData } from '../venta';
import type { PlatformCode } from '../platform-orders';
import type { DocumentoFiscalVenta } from '../documento-fiscal';

export const VENTA_REPOSITORY = Symbol('VentaRepository');

/** Lo que se guarda al crear una venta; el id y las fechas los pone la base. */
export type NuevaVenta = Omit<VentaData, 'id' | '_id' | 'createdAt' | 'updatedAt'>;

/** Un pedido de plataforma ya registrado. */
export interface PedidoRegistrado {
  externalId: string;
  saleNumber: string;
}

/** Lo que el resumen de plataformas suma por plataforma (ventas del rango y por cobrar). */
export interface VentasDePlataforma {
  platform: PlatformCode;
  orders: number;
  sales: number;
  commissionEstimate: number;
}
export interface PorCobrarDePlataforma {
  platform: PlatformCode;
  pendingOrders: number;
  pendingAmount: number;
}

/** Venta con un faltante de stock por regularizar (modo sin conexión). */
export type FaltanteOfflineEstado = NonNullable<
  NonNullable<VentaData['offlineOverride']>['faltantes'][number]['status']
>;

/**
 * Qué campos trae `listarCompletadasDelRango` (cada vista es lo que necesita un
 * cálculo de finanzas; no se baja la venta entera).
 * - ingresos: taxableBase, deliveryFee, deliveryTax
 * - costos: components.cost
 * - costosYTotal: total y components.productId/qty/cost
 * - impuestos: taxTotal, lines.taxKind/taxAmount/taxBase y los del domicilio y las bolsas
 * - total: total
 * - cobros: total, tip, deliveryFee, payment, payments, createdAt
 */
export type VistaVentasDelRango = 'ingresos' | 'costos' | 'costosYTotal' | 'impuestos' | 'total' | 'cobros';

/**
 * Ventas de la empresa activa. Los candados y los cambios de estado son
 * condiciones DENTRO de la misma escritura (anular, liquidar, regularizar): no
 * se lee, se decide y se escribe. Los índices únicos (consecutivo por sede,
 * llave de cobro `offlineId`, pedido de plataforma) los hace cumplir la base.
 */
export interface VentaRepository {
  /**
   * @throws ClaveDuplicadaError con `pedido_plataforma`, `llave_de_cobro` o
   * `numero_de_venta` según el índice que chocó.
   */
  crear(datos: NuevaVenta): Promise<VentaData>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<VentaData | null>;

  /** La venta de esa llave de cobro (u `offlineId`). */
  buscarPorLlave(llave: string): Promise<VentaData | null>;

  eliminar(id: string): Promise<void>;

  /**
   * Ventas que descontaron de ese lote (`components.consumedLots`), las más
   * recientes primero, hasta `limite`. `sedeIds` `null` = sin restricción de sede.
   */
  listarQueConsumieronLote(loteId: string, sedeIds: readonly string[] | null, limite: number): Promise<VentaData[]>;

  /**
   * Ventas COMPLETADAS creadas en [desde, hasta) (de esas sedes, o de todas con
   * `null`; una lista vacía no ve nada), solo con los campos de la vista pedida.
   */
  listarCompletadasDelRango(
    filtro: { desde: Date; hasta: Date; sedeIds: readonly string[] | null },
    vista: VistaVentasDelRango,
  ): Promise<Partial<VentaData>[]>;

  /** Ventas de la sede, las más recientes primero, y cuántas hay en total. */
  listarDeSede(sedeId: string, pagina: number, limite: number): Promise<{ total: number; rows: VentaData[] }>;

  /** Ventas completadas de la sede desde `desde`: cuántas y cuánto suman. */
  resumenCompletadasDesde(sedeId: string, desde: Date): Promise<{ count: number; total: number }>;

  /**
   * Ventas offline sin su documento de contingencia 07/03, las más viejas
   * primero: el total y una muestra.
   */
  pendientesDeContingencia(muestra: number): Promise<{ total: number; ventas: { saleNumber: string; createdAt?: Date }[] }>;

  /** Ventas completadas de la sede con empaque decidido a mano desde `desde`, las más recientes primero. */
  listarConEmpaqueDesde(sedeId: string, desde: Date, limite: number): Promise<Pick<VentaData, 'lines' | 'packaging' | 'createdAt'>[]>;

  // ── Pedidos de plataforma ───────────────────────────────────────────────

  /** El pedido completado de esa plataforma y código externo, si ya está registrado. */
  buscarPedidoDePlataforma(code: PlatformCode, externalId: string): Promise<PedidoRegistrado | null>;

  /** Los pedidos completados de esa plataforma con alguno de esos códigos externos. */
  buscarPedidosDePlataforma(code: PlatformCode, externalIds: readonly string[]): Promise<PedidoRegistrado[]>;

  /**
   * Pedidos de plataforma completados de la sede, el más reciente primero.
   * `pendientes` deja solo los que ninguna liquidación cobró.
   */
  listarPedidosDePlataforma(filtro: {
    sedeId: string;
    platform?: PlatformCode;
    pendientes?: boolean;
    limite: number;
  }): Promise<VentaData[]>;

  /** Ventas y por cobrar por plataforma. `desde`/`hasta` acotan las ventas por fecha de creación. */
  totalesDePlataformas(
    sedeId: string,
    rango: { desde?: Date; hasta?: Date },
  ): Promise<{ ventas: VentasDePlataforma[]; porCobrar: PorCobrarDePlataforma[] }>;

  /** Los pedidos de esas ventas que son de la sede y plataforma, están completados y sin liquidar. */
  listarLibresParaLiquidar(ids: readonly string[], sedeId: string, platform: PlatformCode): Promise<VentaData[]>;

  /**
   * Reserva esos pedidos para la liquidación con una escritura condicionada a
   * que sigan libres. Devuelve cuántos alcanzó a reservar.
   */
  reservarParaLiquidacion(
    ids: readonly string[],
    sedeId: string,
    platform: PlatformCode,
    liquidacionId: string,
  ): Promise<number>;

  /** Suelta los pedidos reservados por una liquidación. */
  liberarDeLiquidacion(liquidacionId: string): Promise<void>;

  // ── Anulación ───────────────────────────────────────────────────────────

  /**
   * "Toma" la venta para anularla: la deja `void` solo si no lo estaba, no
   * está liquidada con una plataforma y ninguno de sus faltantes offline está
   * en regularización. `null` si perdió.
   */
  tomarParaAnular(id: string, estadosDeFaltanteQueBloquean: readonly string[]): Promise<VentaData | null>;

  /** Deshace la anulación: vuelve a `completed` solo si sigue `void`. */
  deshacerAnulacion(id: string): Promise<void>;

  /** Los faltantes offline `pendiente` pasan a `anulado`. */
  anularFaltantesPendientes(id: string): Promise<void>;

  fijarNotaAnulacion(id: string, nota: Record<string, unknown>): Promise<void>;

  // ── Documento fiscal ────────────────────────────────────────────────────

  /** Solo si el documento sigue `pendiente_contingencia_07`. */
  fijarDocumentoFiscalSiPendiente(id: string, documento: DocumentoFiscalVenta): Promise<void>;

  /** Salvo que ya haya un `emitido`: ese no se pisa nunca. */
  fijarDocumentoFiscalSiNoEmitido(id: string, documento: DocumentoFiscalVenta): Promise<void>;

  /** Si sigue pendiente de contingencia, o ya es ese mismo documento. */
  fijarDocumentoFiscalSiPendienteOIgual(id: string, documentoId: string, documento: DocumentoFiscalVenta): Promise<void>;

  // ── Faltantes de stock de ventas offline ────────────────────────────────

  /** Completadas de la sede con algún faltante en esos estados, las más recientes primero. */
  listarConFaltantes(sedeId: string, estados: readonly string[], limite: number): Promise<VentaData[]>;

  /**
   * Toma el candado de regularización de la venta (con vida: uno anterior más
   * viejo que `antesDe` es de una petición que murió). `null` si otro lo tiene
   * o la venta no está `completed`.
   */
  tomarRegularizacion(id: string, ahora: Date, antesDe: Date): Promise<VentaData | null>;

  soltarRegularizacion(id: string): Promise<void>;

  /**
   * Pasa los faltantes de `desde` a `hacia` (todos, o solo el del producto),
   * con campos extra por faltante.
   */
  marcarFaltantes(
    id: string,
    desde: FaltanteOfflineEstado,
    hacia: FaltanteOfflineEstado,
    extra?: { realCost?: number; regularizadoAt?: Date; regularizadoPor?: string },
    productId?: string,
  ): Promise<void>;
}

