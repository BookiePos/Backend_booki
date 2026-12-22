import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService, type TxPg } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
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
import type { ComponenteVentaData, LineaVentaData, LoteConsumidoData, VentaData } from '../../domain/venta';
import { aFecha, indiceDuplicado } from './comun';
import {
  saleComponentLots as LT,
  saleComponents as CP,
  saleFaltantes as FA,
  saleLines as LN,
  sales as S,
} from './sales.schema';

type FilaVenta = typeof S.$inferSelect;
type Faltante = NonNullable<VentaData['offlineOverride']>['faltantes'][number];

const IDX_PEDIDO = 'sales_pedido_plataforma_unico';
const IDX_LLAVE = 'sales_llave_de_cobro_uq';
const IDX_NUMERO = 'sales_business_sede_numero_uq';

function restriccionDe(indice: string): RestriccionUnica {
  if (indice === IDX_PEDIDO) return 'pedido_plataforma';
  if (indice === IDX_LLAVE) return 'llave_de_cobro';
  if (indice === IDX_NUMERO) return 'numero_de_venta';
  return 'desconocida';
}

/** Lo que aporta cada venta a un total de plataforma: lo cobrado más el domicilio. */
const montoPedido = sql`(${S.total} + coalesce(${S.deliveryFee}, 0))`;

const sinNulos = <T extends Record<string, unknown>>(o: T): Partial<T> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined)) as Partial<T>;

/** Cadenas con `trim: true` del esquema Mongoose, en un objeto que viaja como `jsonb`. */
const recortado = <T extends object | null | undefined>(o: T): T =>
  (o
    ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]))
    : o) as T;

// ── Fila → objeto de dominio ─────────────────────────────────────────────────

function aLinea(f: typeof LN.$inferSelect): LineaVentaData {
  return sinNulos({
    productId: f.productId,
    sku: f.sku,
    name: f.name,
    unit: f.unit,
    qty: f.qty,
    unitPrice: f.unitPrice,
    lineTotal: f.lineTotal,
    discountAmount: f.discountAmount,
    discountName: f.discountName,
    ivaRate: f.ivaRate,
    taxKind: f.taxKind,
    taxRate: f.taxRate,
    taxTreatment: f.taxTreatment,
    taxBase: f.taxBase,
    taxAmount: f.taxAmount,
    bagTaxUnit: f.bagTaxUnit,
    bagTax: f.bagTax,
    consumedLots: f.consumedLots,
  }) as unknown as LineaVentaData;
}

function aLote(f: typeof LT.$inferSelect): LoteConsumidoData {
  return sinNulos({ lotId: f.lotId, qty: f.qty, unitCost: f.unitCost }) as unknown as LoteConsumidoData;
}

function aFaltante(f: typeof FA.$inferSelect): Faltante {
  return sinNulos({
    productId: f.productId,
    qty: f.qty,
    unitCost: f.unitCost,
    cost: f.cost,
    status: f.status,
    realCost: f.realCost,
    regularizadoAt: f.regularizadoAt,
    regularizadoPor: f.regularizadoPor,
  }) as unknown as Faltante;
}

interface Hijos {
  lineas: (typeof LN.$inferSelect)[];
  componentes: (typeof CP.$inferSelect)[];
  lotes: (typeof LT.$inferSelect)[];
  faltantes: (typeof FA.$inferSelect)[];
}

/** El `jsonb` del domicilio guarda las fechas como texto: se vuelven `Date`. */
function aDomicilio(d: NonNullable<VentaData['delivery']>): VentaData['delivery'] {
  return sinNulos({
    ...d,
    dispatchedAt: aFecha(d.dispatchedAt),
    deliveredAt: aFecha(d.deliveredAt),
  }) as unknown as VentaData['delivery'];
}

function aVenta(f: FilaVenta, h: Hijos): VentaData {
  const lotesDe = new Map<string, LoteConsumidoData[]>();
  for (const l of h.lotes) lotesDe.set(l.componentId, [...(lotesDe.get(l.componentId) ?? []), aLote(l)]);
  const componentes: ComponenteVentaData[] = h.componentes.map(
    (c) =>
      ({
        productId: c.productId,
        sku: c.sku,
        name: c.name,
        unit: c.unit,
        qty: c.qty,
        cost: c.cost,
        consumedLots: lotesDe.get(c.id) ?? [],
      }) as ComponenteVentaData,
  );
  const faltantes = h.faltantes.map(aFaltante);
  const hayOverride = f.offlineOverrideByUserId !== null || f.offlineOverrideRegularizandoAt !== null;
  const o = sinNulos({
    id: f.id,
    _id: f.id,
    saleNumber: f.saleNumber,
    sedeId: f.sedeId,
    cashierId: f.cashierId,
    cashierEmail: f.cashierEmail,
    cashierName: f.cashierName,
    seller: f.seller,
    status: f.status,
    lines: h.lineas.map(aLinea),
    components: componentes,
    packaging: f.packaging,
    packagingExplicit: f.packagingExplicit,
    subtotal: f.subtotal,
    discount: f.discount,
    discountTotal: f.discountTotal,
    taxableBase: f.taxableBase,
    taxTotal: f.taxTotal,
    total: f.total,
    bagTaxTotal: f.bagTaxTotal,
    tip: f.tip,
    orderType: f.orderType,
    deliveryFee: f.deliveryFee,
    deliveryTaxKind: f.deliveryTaxKind,
    deliveryTaxRate: f.deliveryTaxRate,
    deliveryTaxBase: f.deliveryTaxBase,
    deliveryTax: f.deliveryTax,
    delivery: f.delivery ? aDomicilio(f.delivery) : null,
    payment: f.payment,
    payments: f.payments,
    customer: f.customer,
    customerId: f.customerId,
    cajaSessionId: f.cajaSessionId,
    orderId: f.orderId,
    offlineId: f.offlineId,
    soldAt: f.soldAt,
    offlineTurnoOrigenId: f.offlineTurnoOrigenId,
    offlineOverride: hayOverride
      ? sinNulos({
          byUserId: f.offlineOverrideByUserId,
          byEmail: f.offlineOverrideByEmail,
          at: f.offlineOverrideAt,
          faltantes,
          regularizandoAt: f.offlineOverrideRegularizandoAt,
        })
      : null,
    platform: f.platformCode
      ? sinNulos({
          code: f.platformCode,
          externalId: f.platformExternalId,
          orderedAt: f.platformOrderedAt,
          accountingDate: f.platformAccountingDate,
          commissionEstimate: f.platformCommissionEstimate,
          settlementId: f.platformSettlementId,
        })
      : null,
    documentoFiscal: f.documentoFiscalSolicitado
      ? sinNulos({
          solicitado: f.documentoFiscalSolicitado,
          estado: f.documentoFiscalEstado,
          documentoId: f.documentoFiscalDocumentoId,
          tipo: f.documentoFiscalTipo,
          fullNumber: f.documentoFiscalFullNumber,
          cude: f.documentoFiscalCude,
          qrUrl: f.documentoFiscalQrUrl,
          dianStatus: f.documentoFiscalDianStatus,
          error: f.documentoFiscalError,
        })
      : null,
    notaAnulacion: f.notaAnulacion,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
  });
  return o as unknown as VentaData;
}

/** Trae las ventas con sus hijas (líneas, componentes, lotes, faltantes) en la misma `tx`. Lo comparte `DomicilioPgRepository`. */
export async function armar(tx: TxPg, filas: FilaVenta[], empresa: string): Promise<VentaData[]> {
  if (filas.length === 0) return [];
  const ids = filas.map((f) => f.id);
  const lineas = await tx
    .select()
    .from(LN)
    .where(and(eq(LN.businessId, empresa), inArray(LN.saleId, ids)))
    .orderBy(asc(LN.position));
  const componentes = await tx
    .select()
    .from(CP)
    .where(and(eq(CP.businessId, empresa), inArray(CP.saleId, ids)))
    .orderBy(asc(CP.position));
  const lotes = await tx
    .select()
    .from(LT)
    .where(and(eq(LT.businessId, empresa), inArray(LT.saleId, ids)))
    .orderBy(asc(LT.position));
  const faltantes = await tx
    .select()
    .from(FA)
    .where(and(eq(FA.businessId, empresa), inArray(FA.saleId, ids)))
    .orderBy(asc(FA.position));
  const por = <T extends { saleId: string }>(lista: T[]) => {
    const m = new Map<string, T[]>();
    for (const x of lista) m.set(x.saleId, [...(m.get(x.saleId) ?? []), x]);
    return m;
  };
  const pl = por(lineas);
  const pc = por(componentes);
  const plt = por(lotes);
  const pf = por(faltantes);
  return filas.map((f) =>
    aVenta(f, {
      lineas: pl.get(f.id) ?? [],
      componentes: pc.get(f.id) ?? [],
      lotes: plt.get(f.id) ?? [],
      faltantes: pf.get(f.id) ?? [],
    }),
  );
}

/** Filtro por sedes: `null` = sin restricción; lista vacía = no ve nada. */
const enSedes = (sedeIds: readonly string[] | null): SQL | undefined =>
  sedeIds ? (sedeIds.length ? inArray(S.sedeId, [...sedeIds]) : sql`false`) : undefined;

/** Las columnas del documento fiscal, todas (un `$set` del subdocumento quita lo que falte). */
const columnasFiscales = (d: DocumentoFiscalVenta) => ({
  documentoFiscalSolicitado: d.solicitado ?? null,
  documentoFiscalEstado: d.estado ?? null,
  documentoFiscalDocumentoId: d.documentoId ?? null,
  documentoFiscalTipo: d.tipo ?? null,
  documentoFiscalFullNumber: d.fullNumber ?? null,
  documentoFiscalCude: d.cude ?? null,
  documentoFiscalQrUrl: d.qrUrl ?? null,
  documentoFiscalDianStatus: d.dianStatus ?? null,
  documentoFiscalError: d.error ?? null,
});

/**
 * Las ventas completadas de un turno de caja, enteras (lo que lee el arqueo).
 * Lo comparte `VentasDelTurnoPgRepository` de caja.
 */
export async function ventasCompletadasDelTurno(tx: TxPg, empresa: string, sesionId: string): Promise<VentaData[]> {
  const filas = await tx
    .select()
    .from(S)
    .where(and(eq(S.businessId, empresa), eq(S.cajaSessionId, sesionId), eq(S.status, 'completed')))
    .orderBy(asc(S.createdAt), asc(S.seq));
  return armar(tx, filas, empresa);
}

/**
 * Ventas sobre Postgres: `sales` + hijas `sale_lines`, `sale_components`,
 * `sale_component_lots` y `sale_faltantes` (ver `sales.schema.ts` para el
 * porqué). Los candados por condición son `update … where <condición>
 * returning`; los índices únicos (consecutivo por sede, llave de cobro, pedido
 * de plataforma) los hace cumplir la base y el 23505 se traduce a
 * `ClaveDuplicadaError`, como el E11000 de Mongo.
 */
@Injectable()
export class VentaPgRepository implements VentaRepository {
  constructor(private readonly pg: PostgresService) {}

  /** Lee ventas por condición, con sus hijas; el más reciente primero. */
  private async leer(
    tx: TxPg,
    empresa: string,
    donde: SQL | undefined,
    opciones: { limite?: number; desplazar?: number } = {},
  ): Promise<VentaData[]> {
    const q = tx
      .select()
      .from(S)
      .where(and(eq(S.businessId, empresa), donde))
      .orderBy(desc(S.createdAt), desc(S.seq));
    const filas = await (opciones.limite !== undefined
      ? opciones.desplazar
        ? q.limit(opciones.limite).offset(opciones.desplazar)
        : q.limit(opciones.limite)
      : q);
    return armar(tx, filas, empresa);
  }

  async crear(datos: NuevaVenta): Promise<VentaData> {
    const empresa = empresaParaConsulta();
    try {
      return await this.pg.tenantTx(async (tx) => {
        const id = nuevoId();
        const p = datos.platform;
        const o = datos.offlineOverride;
        const d = datos.documentoFiscal;
        const [fila] = await tx
          .insert(S)
          .values({
            id,
            businessId: empresa,
            saleNumber: datos.saleNumber.trim(),
            sedeId: datos.sedeId,
            cashierId: datos.cashierId,
            cashierEmail: datos.cashierEmail,
            cashierName: datos.cashierName?.trim() ?? null,
            seller: recortado(datos.seller) ?? null,
            status: datos.status ?? 'completed',
            packaging: datos.packaging ?? [],
            packagingExplicit: datos.packagingExplicit ?? false,
            subtotal: datos.subtotal,
            discount: datos.discount ?? null,
            discountTotal: datos.discountTotal ?? 0,
            taxableBase: datos.taxableBase ?? 0,
            taxTotal: datos.taxTotal ?? 0,
            total: datos.total,
            bagTaxTotal: datos.bagTaxTotal ?? 0,
            tip: datos.tip ?? 0,
            orderType: datos.orderType ?? 'mostrador',
            deliveryFee: datos.deliveryFee ?? 0,
            deliveryTaxKind: datos.deliveryTaxKind ?? null,
            deliveryTaxRate: datos.deliveryTaxRate ?? null,
            deliveryTaxBase: datos.deliveryTaxBase ?? null,
            deliveryTax: datos.deliveryTax ?? null,
            delivery: datos.delivery
              ? { ...recortado(datos.delivery), status: datos.delivery.status ?? 'pendiente' }
              : null,
            payment: recortado(datos.payment),
            payments: datos.payments ? datos.payments.map((x) => recortado(x)) : null,
            customer: recortado(datos.customer) ?? null,
            customerId: datos.customerId ?? null,
            cajaSessionId: datos.cajaSessionId ?? null,
            orderId: datos.orderId ?? null,
            offlineId: datos.offlineId ?? null,
            soldAt: datos.soldAt ?? null,
            offlineTurnoOrigenId: datos.offlineTurnoOrigenId ?? null,
            offlineOverrideByUserId: o?.byUserId ?? null,
            offlineOverrideByEmail: o?.byEmail ?? null,
            offlineOverrideAt: o?.at ?? null,
            offlineOverrideRegularizandoAt: o?.regularizandoAt ?? null,
            platformCode: p?.code ?? null,
            platformExternalId: p?.externalId?.trim() ?? null,
            platformOrderedAt: p?.orderedAt ?? null,
            platformAccountingDate: p?.accountingDate ?? null,
            platformCommissionEstimate: p?.commissionEstimate ?? null,
            platformSettlementId: p?.settlementId ?? null,
            ...(d ? columnasFiscales(d) : {}),
            notaAnulacion: datos.notaAnulacion ?? null,
          })
          .returning();

        const lineas = datos.lines ?? [];
        if (lineas.length) {
          await tx.insert(LN).values(
            lineas.map((l, position) => ({
              id: nuevoId(),
              businessId: empresa,
              saleId: id,
              position,
              productId: l.productId,
              sku: l.sku,
              name: l.name,
              unit: l.unit,
              qty: l.qty,
              unitPrice: l.unitPrice,
              lineTotal: l.lineTotal,
              discountAmount: l.discountAmount ?? 0,
              discountName: l.discountName?.trim() ?? null,
              ivaRate: l.ivaRate ?? 0,
              taxKind: l.taxKind ?? 'iva',
              taxRate: l.taxRate ?? 0,
              taxTreatment: l.taxTreatment ?? null,
              taxBase: l.taxBase ?? 0,
              taxAmount: l.taxAmount ?? 0,
              bagTaxUnit: l.bagTaxUnit ?? null,
              bagTax: l.bagTax ?? null,
              consumedLots: l.consumedLots ?? [],
            })),
          );
        }
        for (const [position, c] of (datos.components ?? []).entries()) {
          const componenteId = nuevoId();
          await tx.insert(CP).values({
            id: componenteId,
            businessId: empresa,
            saleId: id,
            position,
            productId: c.productId,
            sku: c.sku,
            name: c.name,
            unit: c.unit,
            qty: c.qty,
            cost: c.cost ?? 0,
          });
          if (c.consumedLots?.length) {
            await tx.insert(LT).values(
              c.consumedLots.map((l, i) => ({
                id: nuevoId(),
                businessId: empresa,
                saleId: id,
                componentId: componenteId,
                position: i,
                lotId: l.lotId ?? null,
                qty: l.qty,
                unitCost: l.unitCost ?? 0,
              })),
            );
          }
        }
        if (o?.faltantes?.length) {
          await tx.insert(FA).values(
            o.faltantes.map((x, position) => ({
              id: nuevoId(),
              businessId: empresa,
              saleId: id,
              position,
              productId: x.productId ?? null,
              qty: x.qty ?? null,
              unitCost: x.unitCost ?? null,
              cost: x.cost ?? null,
              status: x.status ?? null,
              realCost: x.realCost ?? null,
              regularizadoAt: x.regularizadoAt ?? null,
              regularizadoPor: x.regularizadoPor ?? null,
            })),
          );
        }
        return (await armar(tx, [fila!], empresa))[0]!;
      });
    } catch (err) {
      const indice = indiceDuplicado(err);
      if (indice !== null) throw new ClaveDuplicadaError(restriccionDe(indice));
      throw err;
    }
  }

  async buscarPorId(id: string): Promise<VentaData | null> {
    if (!esIdValido(id)) return null;
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => (await this.leer(tx, empresa, eq(S.id, id)))[0] ?? null);
  }

  async buscarPorLlave(llave: string): Promise<VentaData | null> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => (await this.leer(tx, empresa, eq(S.offlineId, llave)))[0] ?? null);
  }

  async listarCompletadasDelRango(
    filtro: { desde: Date; hasta: Date; sedeIds: readonly string[] | null },
    vista: VistaVentasDelRango,
  ): Promise<Partial<VentaData>[]> {
    const empresa = empresaParaConsulta();
    const donde = and(
      eq(S.businessId, empresa),
      eq(S.status, 'completed'),
      gte(S.createdAt, filtro.desde),
      lt(S.createdAt, filtro.hasta),
      enSedes(filtro.sedeIds),
    );
    const idsDelRango = (tx: TxPg) => tx.select({ id: S.id }).from(S).where(donde);
    return this.pg.tenantTx(async (tx) => {
      const conId = <T extends { id: string }>(f: T) => ({ ...f, _id: f.id });
      switch (vista) {
        case 'ingresos': {
          const filas = await tx
            .select({ id: S.id, taxableBase: S.taxableBase, deliveryFee: S.deliveryFee, deliveryTax: S.deliveryTax })
            .from(S)
            .where(donde);
          return filas.map((f) => conId(sinNulos(f) as { id: string })) as unknown as Partial<VentaData>[];
        }
        case 'total': {
          const filas = await tx.select({ id: S.id, total: S.total }).from(S).where(donde);
          return filas.map(conId) as unknown as Partial<VentaData>[];
        }
        case 'cobros': {
          const filas = await tx
            .select({
              id: S.id,
              total: S.total,
              tip: S.tip,
              deliveryFee: S.deliveryFee,
              payment: S.payment,
              payments: S.payments,
              createdAt: S.createdAt,
            })
            .from(S)
            .where(donde);
          return filas.map((f) => conId(sinNulos(f) as { id: string })) as unknown as Partial<VentaData>[];
        }
        case 'costos':
        case 'costosYTotal': {
          const ventas = await tx.select({ id: S.id, total: S.total }).from(S).where(donde);
          const comps = await tx
            .select({ saleId: CP.saleId, productId: CP.productId, qty: CP.qty, cost: CP.cost })
            .from(CP)
            .where(and(eq(CP.businessId, empresa), inArray(CP.saleId, idsDelRango(tx))))
            .orderBy(asc(CP.position));
          const por = new Map<string, unknown[]>();
          for (const c of comps) {
            const item = vista === 'costos' ? { cost: c.cost } : { productId: c.productId, qty: c.qty, cost: c.cost };
            por.set(c.saleId, [...(por.get(c.saleId) ?? []), item]);
          }
          return ventas.map((v) =>
            conId({
              id: v.id,
              ...(vista === 'costosYTotal' ? { total: v.total } : {}),
              components: por.get(v.id) ?? [],
            }),
          ) as unknown as Partial<VentaData>[];
        }
        case 'impuestos': {
          const ventas = await tx
            .select({
              id: S.id,
              taxTotal: S.taxTotal,
              deliveryTaxKind: S.deliveryTaxKind,
              deliveryTaxBase: S.deliveryTaxBase,
              deliveryTax: S.deliveryTax,
              bagTaxTotal: S.bagTaxTotal,
            })
            .from(S)
            .where(donde);
          const lineas = await tx
            .select({ saleId: LN.saleId, taxKind: LN.taxKind, taxAmount: LN.taxAmount, taxBase: LN.taxBase })
            .from(LN)
            .where(and(eq(LN.businessId, empresa), inArray(LN.saleId, idsDelRango(tx))))
            .orderBy(asc(LN.position));
          const por = new Map<string, unknown[]>();
          for (const l of lineas) {
            por.set(l.saleId, [
              ...(por.get(l.saleId) ?? []),
              { taxKind: l.taxKind, taxAmount: l.taxAmount, taxBase: l.taxBase },
            ]);
          }
          return ventas.map((v) =>
            conId({ ...(sinNulos(v) as { id: string }), lines: por.get(v.id) ?? [] }),
          ) as unknown as Partial<VentaData>[];
        }
      }
    });
  }

  async listarQueConsumieronLote(
    loteId: string,
    sedeIds: readonly string[] | null,
    limite: number,
  ): Promise<VentaData[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx((tx) =>
      this.leer(
        tx,
        empresa,
        and(
          sql`exists (select 1 from ${LT} where ${LT.businessId} = ${empresa} and ${LT.saleId} = ${S.id}
            and ${LT.lotId} = ${loteId})`,
          enSedes(sedeIds),
        ),
        { limite },
      ),
    );
  }

  async eliminar(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx(async (tx) => {
      for (const hija of [LT, FA, CP, LN]) {
        await tx.delete(hija).where(and(eq(hija.businessId, empresa), eq(hija.saleId, id)));
      }
      await tx.delete(S).where(and(eq(S.businessId, empresa), eq(S.id, id)));
    });
  }

  async listarDeSede(sedeId: string, pagina: number, limite: number): Promise<{ total: number; rows: VentaData[] }> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const [t] = await tx
        .select({ n: count() })
        .from(S)
        .where(and(eq(S.businessId, empresa), eq(S.sedeId, sedeId)));
      const rows = await this.leer(tx, empresa, eq(S.sedeId, sedeId), {
        limite,
        desplazar: (pagina - 1) * limite,
      });
      return { total: Number(t?.n ?? 0), rows };
    });
  }

  async resumenCompletadasDesde(sedeId: string, desde: Date): Promise<{ count: number; total: number }> {
    const empresa = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .select({ n: count(), total: sql<string>`coalesce(sum(${S.total}), 0)` })
        .from(S)
        .where(
          and(eq(S.businessId, empresa), eq(S.sedeId, sedeId), eq(S.status, 'completed'), gte(S.createdAt, desde)),
        ),
    );
    return { count: Number(f?.n ?? 0), total: Number(f?.total ?? 0) };
  }

  async pendientesDeContingencia(
    muestra: number,
  ): Promise<{ total: number; ventas: { saleNumber: string; createdAt?: Date }[] }> {
    const empresa = empresaParaConsulta();
    const donde = and(eq(S.businessId, empresa), eq(S.documentoFiscalEstado, 'pendiente_contingencia_07'));
    return this.pg.tenantTx(async (tx) => {
      const [t] = await tx.select({ n: count() }).from(S).where(donde);
      const total = Number(t?.n ?? 0);
      if (total === 0) return { total, ventas: [] };
      const ventas = await tx
        .select({ saleNumber: S.saleNumber, createdAt: S.createdAt })
        .from(S)
        .where(donde)
        .orderBy(asc(S.createdAt), asc(S.seq))
        .limit(Math.max(0, muestra));
      return { total, ventas };
    });
  }

  async listarConEmpaqueDesde(
    sedeId: string,
    desde: Date,
    limite: number,
  ): Promise<Pick<VentaData, 'lines' | 'packaging' | 'createdAt'>[]> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .select({ id: S.id, packaging: S.packaging, createdAt: S.createdAt })
        .from(S)
        .where(
          and(
            eq(S.businessId, empresa),
            eq(S.sedeId, sedeId),
            eq(S.status, 'completed'),
            eq(S.packagingExplicit, true),
            gte(S.createdAt, desde),
          ),
        )
        .orderBy(desc(S.createdAt), desc(S.seq))
        .limit(limite);
      if (filas.length === 0) return [];
      const lineas = await tx
        .select({ saleId: LN.saleId, productId: LN.productId })
        .from(LN)
        .where(
          and(
            eq(LN.businessId, empresa),
            inArray(
              LN.saleId,
              filas.map((f) => f.id),
            ),
          ),
        )
        .orderBy(asc(LN.position));
      const por = new Map<string, { productId: string }[]>();
      for (const l of lineas) por.set(l.saleId, [...(por.get(l.saleId) ?? []), { productId: l.productId }]);
      return filas.map((f) => ({
        id: f.id,
        _id: f.id,
        lines: por.get(f.id) ?? [],
        packaging: f.packaging,
        createdAt: f.createdAt,
      })) as unknown as Pick<VentaData, 'lines' | 'packaging' | 'createdAt'>[];
    });
  }

  // ── Pedidos de plataforma ───────────────────────────────────────────────

  async buscarPedidoDePlataforma(code: PlatformCode, externalId: string): Promise<PedidoRegistrado | null> {
    const empresa = empresaParaConsulta();
    const [f] = await this.pg.tenantTx((tx) =>
      tx
        .select({ saleNumber: S.saleNumber })
        .from(S)
        .where(
          and(
            eq(S.businessId, empresa),
            eq(S.platformCode, code),
            eq(S.platformExternalId, externalId),
            eq(S.status, 'completed'),
          ),
        )
        .limit(1),
    );
    return f ? { externalId, saleNumber: f.saleNumber } : null;
  }

  async buscarPedidosDePlataforma(code: PlatformCode, externalIds: readonly string[]): Promise<PedidoRegistrado[]> {
    if (externalIds.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ externalId: S.platformExternalId, saleNumber: S.saleNumber })
        .from(S)
        .where(
          and(
            eq(S.businessId, empresa),
            eq(S.platformCode, code),
            inArray(S.platformExternalId, [...externalIds]),
            eq(S.status, 'completed'),
          ),
        ),
    );
    return filas.map((s) => ({ externalId: s.externalId!, saleNumber: s.saleNumber }));
  }

  /** Solo los campos que seleccionaba Mongo: número, total, domicilio, plataforma y fecha. */
  private aPedido(f: {
    id: string;
    saleNumber: string;
    total: number;
    deliveryFee: number;
    createdAt: Date;
    platformCode: string | null;
    platformExternalId: string | null;
    platformOrderedAt: string | null;
    platformAccountingDate: string | null;
    platformCommissionEstimate: number | null;
    platformSettlementId: string | null;
  }): VentaData {
    return {
      id: f.id,
      _id: f.id,
      saleNumber: f.saleNumber,
      total: f.total,
      deliveryFee: f.deliveryFee,
      ...(f.platformCode
        ? {
            platform: sinNulos({
              code: f.platformCode,
              externalId: f.platformExternalId,
              orderedAt: f.platformOrderedAt,
              accountingDate: f.platformAccountingDate,
              commissionEstimate: f.platformCommissionEstimate,
              settlementId: f.platformSettlementId,
            }),
          }
        : {}),
      createdAt: f.createdAt,
    } as unknown as VentaData;
  }

  private readonly columnasPedido = {
    id: S.id,
    saleNumber: S.saleNumber,
    total: S.total,
    deliveryFee: S.deliveryFee,
    createdAt: S.createdAt,
    platformCode: S.platformCode,
    platformExternalId: S.platformExternalId,
    platformOrderedAt: S.platformOrderedAt,
    platformAccountingDate: S.platformAccountingDate,
    platformCommissionEstimate: S.platformCommissionEstimate,
    platformSettlementId: S.platformSettlementId,
  };

  async listarPedidosDePlataforma(filtro: {
    sedeId: string;
    platform?: PlatformCode;
    pendientes?: boolean;
    limite: number;
  }): Promise<VentaData[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select(this.columnasPedido)
        .from(S)
        .where(
          and(
            eq(S.businessId, empresa),
            eq(S.sedeId, filtro.sedeId),
            eq(S.status, 'completed'),
            filtro.platform ? eq(S.platformCode, filtro.platform) : inArray(S.platformCode, [...PLATFORM_CODES]),
            filtro.pendientes ? isNull(S.platformSettlementId) : undefined,
          ),
        )
        .orderBy(desc(S.createdAt), desc(S.seq))
        .limit(filtro.limite),
    );
    return filas.map((f) => this.aPedido(f));
  }

  async totalesDePlataformas(
    sedeId: string,
    rango: { desde?: Date; hasta?: Date },
  ): Promise<{ ventas: VentasDePlataforma[]; porCobrar: PorCobrarDePlataforma[] }> {
    const empresa = empresaParaConsulta();
    const base = [
      eq(S.businessId, empresa),
      eq(S.sedeId, sedeId),
      eq(S.status, 'completed'),
      inArray(S.platformCode, [...PLATFORM_CODES]),
    ];
    return this.pg.tenantTx(async (tx) => {
      const ventas = await tx
        .select({
          platform: S.platformCode,
          orders: count(),
          sales: sql<string>`coalesce(sum(${montoPedido}), 0)`,
          commissionEstimate: sql<string>`coalesce(sum(coalesce(${S.platformCommissionEstimate}, 0)), 0)`,
        })
        .from(S)
        .where(
          and(
            ...base,
            rango.desde ? gte(S.createdAt, rango.desde) : undefined,
            rango.hasta ? lte(S.createdAt, rango.hasta) : undefined,
          ),
        )
        .groupBy(S.platformCode)
        .orderBy(S.platformCode);
      const saldos = await tx
        .select({
          platform: S.platformCode,
          pendingOrders: count(),
          pendingAmount: sql<string>`coalesce(sum(${montoPedido}), 0)`,
        })
        .from(S)
        .where(and(...base, isNull(S.platformSettlementId)))
        .groupBy(S.platformCode)
        .orderBy(S.platformCode);
      return {
        ventas: ventas.map((v) => ({
          platform: v.platform as PlatformCode,
          orders: Number(v.orders),
          sales: Number(v.sales),
          commissionEstimate: Number(v.commissionEstimate),
        })),
        porCobrar: saldos.map((v) => ({
          platform: v.platform as PlatformCode,
          pendingOrders: Number(v.pendingOrders),
          pendingAmount: Number(v.pendingAmount),
        })),
      };
    });
  }

  async listarLibresParaLiquidar(ids: readonly string[], sedeId: string, platform: PlatformCode): Promise<VentaData[]> {
    if (ids.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select(this.columnasPedido)
        .from(S)
        .where(
          and(
            eq(S.businessId, empresa),
            inArray(S.id, [...ids]),
            eq(S.sedeId, sedeId),
            eq(S.status, 'completed'),
            eq(S.platformCode, platform),
            isNull(S.platformSettlementId),
          ),
        ),
    );
    return filas.map((f) => this.aPedido(f));
  }

  async reservarParaLiquidacion(
    ids: readonly string[],
    sedeId: string,
    platform: PlatformCode,
    liquidacionId: string,
  ): Promise<number> {
    if (ids.length === 0) return 0;
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .update(S)
        .set({ platformSettlementId: liquidacionId })
        .where(
          and(
            eq(S.businessId, empresa),
            inArray(S.id, [...ids]),
            eq(S.sedeId, sedeId),
            eq(S.status, 'completed'),
            eq(S.platformCode, platform),
            isNull(S.platformSettlementId),
          ),
        )
        .returning({ id: S.id }),
    );
    return filas.length;
  }

  async liberarDeLiquidacion(liquidacionId: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(S)
        .set({ platformSettlementId: null })
        .where(and(eq(S.businessId, empresa), eq(S.platformSettlementId, liquidacionId))),
    );
  }

  // ── Anulación ───────────────────────────────────────────────────────────

  async tomarParaAnular(id: string, estadosDeFaltanteQueBloquean: readonly string[]): Promise<VentaData | null> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const bloquean = estadosDeFaltanteQueBloquean.length
        ? sql`not exists (select 1 from ${FA} where ${FA.businessId} = ${empresa} and ${FA.saleId} = ${S.id}
            and ${inArray(FA.status, [...estadosDeFaltanteQueBloquean])})`
        : undefined;
      const filas = await tx
        .update(S)
        .set({ status: 'void' })
        .where(
          and(
            eq(S.businessId, empresa),
            eq(S.id, id),
            ne(S.status, 'void'),
            // Una liquidación de plataforma que se coló entre la revisión y este flip gana.
            isNull(S.platformSettlementId),
            // Lo mismo con una regularización de faltantes que empezó entre medias.
            bloquean,
          ),
        )
        .returning({ id: S.id });
      if (filas.length === 0) return null;
      return (await this.leer(tx, empresa, eq(S.id, id)))[0] ?? null;
    });
  }

  async deshacerAnulacion(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(S)
        .set({ status: 'completed' })
        .where(and(eq(S.businessId, empresa), eq(S.id, id), eq(S.status, 'void'))),
    );
  }

  async anularFaltantesPendientes(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(FA)
        .set({ status: 'anulado' })
        .where(and(eq(FA.businessId, empresa), eq(FA.saleId, id), eq(FA.status, 'pendiente'))),
    );
  }

  async fijarNotaAnulacion(id: string, nota: Record<string, unknown>): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(S)
        .set({ notaAnulacion: nota })
        .where(and(eq(S.businessId, empresa), eq(S.id, id))),
    );
  }

  // ── Documento fiscal ────────────────────────────────────────────────────

  private async fijarDocumento(id: string, documento: DocumentoFiscalVenta, condicion: SQL | undefined) {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(S)
        .set(columnasFiscales(documento))
        .where(and(eq(S.businessId, empresa), eq(S.id, id), condicion)),
    );
  }

  fijarDocumentoFiscalSiPendiente(id: string, documento: DocumentoFiscalVenta): Promise<void> {
    return this.fijarDocumento(id, documento, eq(S.documentoFiscalEstado, 'pendiente_contingencia_07'));
  }

  /** `estado != 'emitido'` también deja pasar a la venta sin documento. */
  fijarDocumentoFiscalSiNoEmitido(id: string, documento: DocumentoFiscalVenta): Promise<void> {
    return this.fijarDocumento(id, documento, sql`${S.documentoFiscalEstado} is distinct from 'emitido'`);
  }

  fijarDocumentoFiscalSiPendienteOIgual(
    id: string,
    documentoId: string,
    documento: DocumentoFiscalVenta,
  ): Promise<void> {
    return this.fijarDocumento(
      id,
      documento,
      or(eq(S.documentoFiscalEstado, 'pendiente_contingencia_07'), eq(S.documentoFiscalDocumentoId, documentoId)),
    );
  }

  // ── Faltantes de stock de ventas offline ────────────────────────────────

  async listarConFaltantes(sedeId: string, estados: readonly string[], limite: number): Promise<VentaData[]> {
    if (estados.length === 0) return [];
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx((tx) =>
      this.leer(
        tx,
        empresa,
        and(
          eq(S.sedeId, sedeId),
          eq(S.status, 'completed'),
          sql`exists (select 1 from ${FA} where ${FA.businessId} = ${empresa} and ${FA.saleId} = ${S.id}
            and ${inArray(FA.status, [...estados])})`,
        ),
        { limite },
      ),
    );
  }

  async tomarRegularizacion(id: string, ahora: Date, antesDe: Date): Promise<VentaData | null> {
    const empresa = empresaParaConsulta();
    return this.pg.tenantTx(async (tx) => {
      const filas = await tx
        .update(S)
        .set({ offlineOverrideRegularizandoAt: ahora })
        .where(
          and(
            eq(S.businessId, empresa),
            eq(S.id, id),
            eq(S.status, 'completed'),
            or(isNull(S.offlineOverrideRegularizandoAt), lt(S.offlineOverrideRegularizandoAt, antesDe)),
          ),
        )
        .returning({ id: S.id });
      if (filas.length === 0) return null;
      return (await this.leer(tx, empresa, eq(S.id, id)))[0] ?? null;
    });
  }

  async soltarRegularizacion(id: string): Promise<void> {
    const empresa = empresaParaConsulta();
    await this.pg.tenantTx((tx) =>
      tx
        .update(S)
        .set({ offlineOverrideRegularizandoAt: null })
        .where(and(eq(S.businessId, empresa), eq(S.id, id))),
    );
  }

  async marcarFaltantes(
    id: string,
    desde: FaltanteOfflineEstado,
    hacia: FaltanteOfflineEstado,
    extra: { realCost?: number; regularizadoAt?: Date; regularizadoPor?: string } = {},
    productId?: string,
  ): Promise<void> {
    const empresa = empresaParaConsulta();
    const set: Record<string, unknown> = { status: hacia };
    for (const [k, v] of Object.entries(extra)) if (v !== undefined) set[k] = v;
    await this.pg.tenantTx((tx) =>
      tx
        .update(FA)
        .set(set)
        .where(
          and(
            eq(FA.businessId, empresa),
            eq(FA.saleId, id),
            eq(FA.status, desde),
            productId ? eq(FA.productId, productId) : undefined,
          ),
        ),
    );
  }
}
