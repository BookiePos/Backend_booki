import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { DocumentoFiscalVenta } from '../../domain/documento-fiscal';
import { PLATFORM_CODES, type PlatformCode } from '../../domain/platform-orders';
import { ClaveDuplicadaError, type RestriccionUnica } from '../../domain/repositories/errores';
import type {
  FaltanteOfflineEstado,
  NuevaVenta,
  PedidoRegistrado,
  PorCobrarDePlataforma,
  VentaRepository,
  VentasDePlataforma,
  VistaVentasDelRango,
} from '../../domain/repositories/venta.repository';
import type { VentaData } from '../../domain/venta';
import { Sale, SaleDocument } from '../schemas/sale.schema';
import { aPlano, conObjectIds, esClaveDuplicada, idValido, oid } from './plano';

const plano = (doc: SaleDocument): VentaData => aPlano<VentaData>(doc);

/** Campos que baja cada vista de `listarCompletadasDelRango`. */
const CAMPOS_DE_VISTA: Record<VistaVentasDelRango, string> = {
  ingresos: 'taxableBase deliveryFee deliveryTax',
  costos: 'components.cost',
  costosYTotal: 'total components.productId components.qty components.cost',
  impuestos:
    'taxTotal lines.taxKind lines.taxAmount lines.taxBase deliveryTaxKind deliveryTaxBase deliveryTax bagTaxTotal',
  total: 'total',
  cobros: 'total tip deliveryFee payment payments createdAt',
};

/** Qué restricción única chocó, según el índice que reporta Mongo. */
function restriccionDe(err: { keyPattern?: Record<string, unknown>; message?: string }): RestriccionUnica {
  if (err.keyPattern?.['platform.externalId'] !== undefined || /pedido_plataforma_unico/.test(err.message ?? '')) {
    return 'pedido_plataforma';
  }
  if (err.keyPattern?.offlineId !== undefined) return 'llave_de_cobro';
  if (err.keyPattern?.saleNumber !== undefined) return 'numero_de_venta';
  return 'desconocida';
}

/** Referencias que la venta guarda como ObjectId (el esquema las deja Mixed y no convierte). */
const REFS_VENTA = [
  'sedeId',
  'customerId',
  'cajaSessionId',
  'orderId',
  'offlineTurnoOrigenId',
  'seller.employeeId',
  'lines.productId',
  'lines.consumedLots.lotId',
  'components.productId',
  'components.consumedLots.lotId',
  'packaging.productId',
  'delivery.zoneId',
  'platform.settlementId',
  'offlineOverride.faltantes.productId',
] as const;

/** Lo que aporta cada venta a un total de plataforma: lo cobrado más el domicilio. */
const MONTO_PEDIDO = { $add: ['$total', { $ifNull: ['$deliveryFee', 0] }] };

/**
 * Ventas sobre Mongo (`sales`). Las consultas, los candados por condición y los
 * índices únicos (consecutivo, llave de cobro, pedido de plataforma) son los
 * que tenían `SalesService` y los servicios de plataforma y modo sin conexión.
 */
@Injectable()
export class VentaMongoRepository implements VentaRepository {
  constructor(@InjectModel(Sale.name) private readonly ventas: Model<SaleDocument>) {}

  async crear(datos: NuevaVenta): Promise<VentaData> {
    try {
      const doc = await this.ventas.create(conObjectIds(datos, REFS_VENTA) as never);
      return plano(doc);
    } catch (err) {
      if (esClaveDuplicada(err)) throw new ClaveDuplicadaError(restriccionDe(err));
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<VentaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.ventas.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorLlave(llave: string): Promise<VentaData | null> {
    const doc = await this.ventas.findOne({ offlineId: llave }).exec();
    return doc ? plano(doc) : null;
  }

  async listarCompletadasDelRango(
    filtro: { desde: Date; hasta: Date; sedeIds: readonly string[] | null },
    vista: VistaVentasDelRango,
  ): Promise<Partial<VentaData>[]> {
    const query: Record<string, unknown> = {
      status: 'completed',
      createdAt: { $gte: filtro.desde, $lt: filtro.hasta },
    };
    // Una lista vacía no ve nada (no es «sin restricción»: eso es `null`).
    if (filtro.sedeIds) query.sedeId = { $in: filtro.sedeIds.map(oid) };
    const docs = await this.ventas.find(query).select(CAMPOS_DE_VISTA[vista]).exec();
    return docs.map((d) => aPlano<Partial<VentaData>>(d));
  }

  async listarQueConsumieronLote(
    loteId: string,
    sedeIds: readonly string[] | null,
    limite: number,
  ): Promise<VentaData[]> {
    const filtro: Record<string, unknown> = { 'components.consumedLots.lotId': oid(loteId) };
    if (sedeIds) filtro.sedeId = { $in: sedeIds.map(oid) };
    const docs = await this.ventas.find(filtro).sort({ createdAt: -1 }).limit(limite).exec();
    return docs.map(plano);
  }

  async eliminar(id: string): Promise<void> {
    await this.ventas.deleteOne({ _id: oid(id) }).exec();
  }

  async listarDeSede(sedeId: string, pagina: number, limite: number): Promise<{ total: number; rows: VentaData[] }> {
    const filter = { sedeId: oid(sedeId) };
    const [total, docs] = await Promise.all([
      this.ventas.countDocuments(filter).exec(),
      this.ventas
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((pagina - 1) * limite)
        .limit(limite)
        .exec(),
    ]);
    return { total, rows: docs.map(plano) };
  }

  async resumenCompletadasDesde(sedeId: string, desde: Date): Promise<{ count: number; total: number }> {
    const docs = await this.ventas
      .find({ sedeId: oid(sedeId), status: 'completed', createdAt: { $gte: desde } })
      .select('total')
      .exec();
    return { count: docs.length, total: docs.reduce((sum, s) => sum + s.total, 0) };
  }

  async pendientesDeContingencia(
    muestra: number,
  ): Promise<{ total: number; ventas: { saleNumber: string; createdAt?: Date }[] }> {
    const filtro = { 'documentoFiscal.estado': 'pendiente_contingencia_07' as const };
    const total = await this.ventas.countDocuments(filtro).exec();
    if (total === 0) return { total, ventas: [] };
    const ventas = await this.ventas
      .find(filtro)
      .select({ saleNumber: 1, createdAt: 1 })
      .sort({ createdAt: 1 })
      .limit(Math.max(0, muestra))
      .lean()
      .exec();
    return {
      total,
      ventas: ventas.map((v) => ({ saleNumber: v.saleNumber, createdAt: (v as { createdAt?: Date }).createdAt })),
    };
  }

  async listarConEmpaqueDesde(
    sedeId: string,
    desde: Date,
    limite: number,
  ): Promise<Pick<VentaData, 'lines' | 'packaging' | 'createdAt'>[]> {
    const docs = await this.ventas
      .find({ sedeId: oid(sedeId), status: 'completed', packagingExplicit: true, createdAt: { $gte: desde } })
      .select('lines.productId packaging createdAt')
      .sort({ createdAt: -1 })
      .limit(limite)
      .lean()
      .exec();
    return docs.map((d) => aPlano<VentaData>(d as unknown as Record<string, unknown>));
  }

  // ── Pedidos de plataforma ───────────────────────────────────────────────

  async buscarPedidoDePlataforma(code: PlatformCode, externalId: string): Promise<PedidoRegistrado | null> {
    const doc = await this.ventas
      .findOne({ 'platform.code': code, 'platform.externalId': externalId, status: 'completed' })
      .select('saleNumber')
      .exec();
    return doc ? { externalId, saleNumber: doc.saleNumber } : null;
  }

  async buscarPedidosDePlataforma(code: PlatformCode, externalIds: readonly string[]): Promise<PedidoRegistrado[]> {
    const docs = await this.ventas
      .find({ 'platform.code': code, 'platform.externalId': { $in: [...externalIds] }, status: 'completed' })
      .select('saleNumber platform.externalId')
      .exec();
    return docs.map((s) => ({ externalId: s.platform!.externalId, saleNumber: s.saleNumber }));
  }

  async listarPedidosDePlataforma(filtro: {
    sedeId: string;
    platform?: PlatformCode;
    pendientes?: boolean;
    limite: number;
  }): Promise<VentaData[]> {
    const query: Record<string, unknown> = {
      sedeId: oid(filtro.sedeId),
      status: 'completed',
      'platform.code': filtro.platform ?? { $in: PLATFORM_CODES },
    };
    if (filtro.pendientes) query['platform.settlementId'] = { $exists: false };
    const docs = await this.ventas
      .find(query)
      .sort({ createdAt: -1 })
      .limit(filtro.limite)
      .select('saleNumber total deliveryFee platform createdAt')
      .exec();
    return docs.map(plano);
  }

  async totalesDePlataformas(
    sedeId: string,
    rango: { desde?: Date; hasta?: Date },
  ): Promise<{ ventas: VentasDePlataforma[]; porCobrar: PorCobrarDePlataforma[] }> {
    const base = { sedeId: oid(sedeId), status: 'completed', 'platform.code': { $in: [...PLATFORM_CODES] } };
    const fechas: Record<string, Date> = {};
    if (rango.desde) fechas.$gte = rango.desde;
    if (rango.hasta) fechas.$lte = rango.hasta;
    const [ventas, saldos] = await Promise.all([
      this.ventas
        .aggregate<{ _id: PlatformCode; orders: number; sales: number; commissionEstimate: number }>([
          { $match: { ...base, ...(rango.desde || rango.hasta ? { createdAt: fechas } : {}) } },
          {
            $group: {
              _id: '$platform.code',
              orders: { $sum: 1 },
              sales: { $sum: MONTO_PEDIDO },
              commissionEstimate: { $sum: { $ifNull: ['$platform.commissionEstimate', 0] } },
            },
          },
        ])
        .exec(),
      this.ventas
        .aggregate<{ _id: PlatformCode; pendingOrders: number; pendingAmount: number }>([
          { $match: { ...base, 'platform.settlementId': { $exists: false } } },
          { $group: { _id: '$platform.code', pendingOrders: { $sum: 1 }, pendingAmount: { $sum: MONTO_PEDIDO } } },
        ])
        .exec(),
    ]);
    return {
      ventas: ventas.map(({ _id, ...r }) => ({ platform: _id, ...r })),
      porCobrar: saldos.map(({ _id, ...r }) => ({ platform: _id, ...r })),
    };
  }

  async listarLibresParaLiquidar(ids: readonly string[], sedeId: string, platform: PlatformCode): Promise<VentaData[]> {
    const docs = await this.ventas
      .find({
        _id: { $in: ids.map(oid) },
        sedeId: oid(sedeId),
        status: 'completed',
        'platform.code': platform,
        'platform.settlementId': { $exists: false },
      })
      .select('total deliveryFee platform createdAt')
      .exec();
    return docs.map(plano);
  }

  async reservarParaLiquidacion(
    ids: readonly string[],
    sedeId: string,
    platform: PlatformCode,
    liquidacionId: string,
  ): Promise<number> {
    const res = await this.ventas
      .updateMany(
        {
          _id: { $in: ids.map(oid) },
          sedeId: oid(sedeId),
          status: 'completed',
          'platform.code': platform,
          'platform.settlementId': { $exists: false },
        },
        { $set: { 'platform.settlementId': oid(liquidacionId) } },
      )
      .exec();
    return res.modifiedCount;
  }

  async liberarDeLiquidacion(liquidacionId: string): Promise<void> {
    await this.ventas
      .updateMany({ 'platform.settlementId': oid(liquidacionId) }, { $unset: { 'platform.settlementId': '' } })
      .exec();
  }

  // ── Anulación ───────────────────────────────────────────────────────────

  async tomarParaAnular(id: string, estadosDeFaltanteQueBloquean: readonly string[]): Promise<VentaData | null> {
    const doc = await this.ventas
      .findOneAndUpdate(
        {
          _id: oid(id),
          status: { $ne: 'void' },
          // Una liquidación de plataforma que se coló entre la revisión y este
          // flip gana: el pedido ya no se puede anular.
          'platform.settlementId': { $exists: false },
          // Lo mismo con una regularización de faltantes que empezó entre medias.
          'offlineOverride.faltantes.status': { $nin: [...estadosDeFaltanteQueBloquean] },
        },
        { $set: { status: 'void' } },
        { new: true },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async deshacerAnulacion(id: string): Promise<void> {
    await this.ventas.updateOne({ _id: oid(id), status: 'void' }, { $set: { status: 'completed' } }).exec();
  }

  async anularFaltantesPendientes(id: string): Promise<void> {
    await this.ventas
      .updateOne(
        { _id: oid(id) },
        { $set: { 'offlineOverride.faltantes.$[f].status': 'anulado' } },
        { arrayFilters: [{ 'f.status': 'pendiente' }] },
      )
      .exec();
  }

  async fijarNotaAnulacion(id: string, nota: Record<string, unknown>): Promise<void> {
    await this.ventas.updateOne({ _id: oid(id) }, { $set: { notaAnulacion: nota } }).exec();
  }

  // ── Documento fiscal ────────────────────────────────────────────────────

  async fijarDocumentoFiscalSiPendiente(id: string, documento: DocumentoFiscalVenta): Promise<void> {
    await this.ventas
      .updateOne(
        { _id: oid(id), 'documentoFiscal.estado': 'pendiente_contingencia_07' },
        { $set: { documentoFiscal: documento } },
      )
      .exec();
  }

  async fijarDocumentoFiscalSiNoEmitido(id: string, documento: DocumentoFiscalVenta): Promise<void> {
    await this.ventas
      .updateOne({ _id: oid(id), 'documentoFiscal.estado': { $ne: 'emitido' } }, { $set: { documentoFiscal: documento } })
      .exec();
  }

  async fijarDocumentoFiscalSiPendienteOIgual(
    id: string,
    documentoId: string,
    documento: DocumentoFiscalVenta,
  ): Promise<void> {
    await this.ventas
      .updateOne(
        {
          _id: oid(id),
          $or: [{ 'documentoFiscal.estado': 'pendiente_contingencia_07' }, { 'documentoFiscal.documentoId': documentoId }],
        },
        { $set: { documentoFiscal: documento } },
      )
      .exec();
  }

  // ── Faltantes de stock de ventas offline ────────────────────────────────

  async listarConFaltantes(sedeId: string, estados: readonly string[], limite: number): Promise<VentaData[]> {
    const docs = await this.ventas
      .find({
        sedeId: oid(sedeId),
        status: 'completed',
        'offlineOverride.faltantes.status': { $in: [...estados] },
      })
      .sort({ createdAt: -1 })
      .limit(limite)
      .exec();
    return docs.map(plano);
  }

  async tomarRegularizacion(id: string, ahora: Date, antesDe: Date): Promise<VentaData | null> {
    const doc = await this.ventas
      .findOneAndUpdate(
        {
          _id: oid(id),
          status: 'completed',
          $or: [
            { 'offlineOverride.regularizandoAt': { $exists: false } },
            { 'offlineOverride.regularizandoAt': { $lt: antesDe } },
          ],
        },
        { $set: { 'offlineOverride.regularizandoAt': ahora } },
        { returnDocument: 'after' },
      )
      .exec();
    return doc ? plano(doc) : null;
  }

  async soltarRegularizacion(id: string): Promise<void> {
    await this.ventas.updateOne({ _id: oid(id) }, { $unset: { 'offlineOverride.regularizandoAt': 1 } }).exec();
  }

  async marcarFaltantes(
    id: string,
    desde: FaltanteOfflineEstado,
    hacia: FaltanteOfflineEstado,
    extra: { realCost?: number; regularizadoAt?: Date; regularizadoPor?: string } = {},
    productId?: string,
  ): Promise<void> {
    await this.ventas
      .updateOne(
        { _id: oid(id) },
        {
          $set: {
            'offlineOverride.faltantes.$[f].status': hacia,
            ...Object.fromEntries(
              Object.entries(extra).map(([k, v]) => [`offlineOverride.faltantes.$[f].${k}`, v]),
            ),
          },
        },
        {
          arrayFilters: [productId ? { 'f.status': desde, 'f.productId': oid(productId) } : { 'f.status': desde }],
        },
      )
      .exec();
  }
}
