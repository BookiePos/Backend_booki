import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import {
  IMAGE_MIMES,
  validateUploadedFile,
} from '../../../shared/storage/file-signature';
import { StorageService } from '../../../shared/storage/storage.service';
import { TenantContext } from '../../../shared/tenancy/tenant-context';
import { BusinessService } from '../../control/application/business.service';
import { ProductsService } from '../../inventory/application/products.service';
import { SuppliersService } from '../../suppliers/application/suppliers.service';
import { PurchasingService } from '../../purchasing/application/purchasing.service';
import { FinanceService } from '../../finance/application/finance.service';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import {
  allowedSedeIds,
  assertSedeAccess,
  hasSedeAccess,
  type SedeScopeUser,
} from '../../core-auth/domain/sede-access';
import { cop, redondearA } from '../../finance/domain/money.util';
import type { FinancePaymentMethod } from '../../finance/domain/finance.constants';
import type {
  BorradorProductoNuevoData,
  CambiosFactura,
  FacturaEscaneadaData,
  HistorialData,
  PaginaData,
} from '../domain/factura-escaneada';
import { esIdValido } from '../domain/id-valido';
import {
  FACTURA_ESCANEADA_REPOSITORY,
  type FacturaEscaneadaRepository,
} from '../domain/repositories/factura-escaneada.repository';
import {
  INVOICE_IMAGE_MAX_BYTES,
  INVOICE_FREE_EXTRACTIONS,
  INVOICE_IMAGE_TYPES_LABEL,
  INVOICE_TEXT_MAX_CHARS,
  InvoiceScanStatus,
  ScanAction,
  taxCodeForRate,
} from '../domain/invoice-scan.constants';
import {
  ExtractedInvoice,
  ExtractedLine,
  normalizeDraft,
} from '../domain/invoice-extraction';
import { qtyFitsPurchaseLine } from '../domain/line-classification';
import { UblInvoiceError, parseUblInvoice } from '../domain/ubl-invoice';
import { newProductMissing } from '../domain/new-product-draft';
import { INVOICE_EXTRACTOR, InvoiceExtractor } from './invoice-extractor';
import { InvoiceMatchingService } from './invoice-matching.service';
import { UpdateInvoiceScanDto } from './dto/invoice-scan.dto';
import { ApplyAsExpenseDto } from './dto/apply-as-expense.dto';
import { contar } from '../../../shared/texto/contar';

/** Archivo subido. Se declara aquí para no añadir `@types/multer` al proyecto. */
/** Campos que llena el emparejamiento con proveedores y productos. */
const CAMPOS_EMPAREJADOS = [
  'supplierMatch',
  'supplierId',
  'supplierDocNumber',
  'invoiceNumber',
  'lineDecisions',
] as const satisfies readonly (keyof CambiosFactura)[];

/** Lo que cambia una lectura (buena o fallida) de la factura. */
const CAMPOS_DE_LECTURA = [
  'pages',
  'draft',
  'status',
  'error',
  ...CAMPOS_EMPAREJADOS,
] as const satisfies readonly (keyof CambiosFactura)[];

export interface UploadedInvoiceImage {
  buffer: Buffer;
  mimetype: string;
  size: number;
  originalname?: string;
}

@Injectable()
export class InvoiceScanService {
  private readonly logger = new Logger('InvoiceScanService');
  /** Entradas de historial agregadas en memoria que aún no se escribieron. */
  private readonly historialNuevo = new WeakMap<FacturaEscaneadaData, HistorialData[]>();

  constructor(
    @Inject(FACTURA_ESCANEADA_REPOSITORY)
    private readonly scans: FacturaEscaneadaRepository,
    @Inject(INVOICE_EXTRACTOR)
    private readonly extractor: InvoiceExtractor,
    private readonly matching: InvoiceMatchingService,
    private readonly storage: StorageService,
    private readonly businesses: BusinessService,
    private readonly suppliers: SuppliersService,
    private readonly products: ProductsService,
    private readonly purchasing: PurchasingService,
    private readonly finance: FinanceService,
  ) {}

  // ─── Subida ───────────────────────────────────────────────────────────────

  /**
   * Guarda la foto y crea la factura en estado `uploaded`.
   *
   * La cuota se consume aquí y no al extraer porque es la subida la que ya
   * comprometió almacenamiento; y así un reintento de lectura fallida no vuelve
   * a cobrar. Por lo mismo se comprueba antes que el store esté configurado:
   * cobrar un escaneo que nunca se llegó a guardar sería peor que no cobrarlo.
   */
  async upload(
    file: UploadedInvoiceImage,
    user: JwtUser,
    /** Texto del PDF, si el navegador lo pudo extraer. */
    text?: string,
    /**
     * XML de la factura electrónica DIAN (el `AttachedDocument` del correo o
     * la `Invoice` suelta). Con él la factura sale leída de una vez, con los
     * datos exactos del documento y sin pasar por la IA.
     */
    xml?: string,
  ): Promise<FacturaEscaneadaData> {
    if (file.size > INVOICE_IMAGE_MAX_BYTES) {
      throw new BadRequestException(
        `La imagen supera los ${redondearA(INVOICE_IMAGE_MAX_BYTES / 1024 / 1024, 0)} MB.`,
      );
    }
    // El tipo sale de los bytes, no del mimetype que declara el cliente.
    const detected = validateUploadedFile(
      file.buffer,
      IMAGE_MIMES,
      INVOICE_IMAGE_TYPES_LABEL,
    );
    const extension = detected.ext;

    // El XML se interpreta ANTES de cobrar y de subir nada: uno que no es una
    // factura de la DIAN se rechaza sin costarle un escaneo al negocio.
    let fromXml: ExtractedInvoice | undefined;
    if (xml?.trim()) {
      try {
        fromXml = parseUblInvoice(xml);
      } catch (err) {
        throw new BadRequestException(
          err instanceof UblInvoiceError
            ? err.message
            : 'El XML no se pudo leer como factura electrónica de la DIAN.',
        );
      }
    }

    // Antes de cobrar: si no hay almacenamiento la subida va a fallar igual, y
    // un 503 de configuración no debe costarle un escaneo al negocio.
    this.storage.assertAvailable();

    const ctx = TenantContext.currentOrThrow();
    await this.businesses.consumeScan(ctx.businessId, ctx.plan);

    const pathname = `facturas/${ctx.businessId}/${Date.now()}-${randomBytes(6).toString('hex')}.${extension}`;
    // Bucket privado (ítem 3.8): la factura no se lee sin pasar por el API.
    const stored = await this.storage.uploadPrivado(
      pathname,
      file.buffer,
      detected.mime,
    );

    const conTexto = Boolean(text && text.trim().length > 0);
    const scan = await this.scans.crear({
      // Nace con la sede de quien la sube si tiene una sola; si tiene varias se
      // elige al revisarla, y mientras tanto solo la ve su gente (ítem 3.10).
      ...this.sedeDeOrigen(user),
      pages: [
        {
          imagePathname: stored.pathname,
          privada: true,
          text: conTexto ? text : undefined,
        },
      ],
      status: 'uploaded',
      createdByEmail: user.email,
      history: [
        {
          at: new Date(),
          userEmail: user.email,
          action: 'uploaded',
          detail: fromXml
            ? 'Factura electrónica subida con su XML'
            : conTexto
              ? 'PDF subido con su texto (se leerá sin OCR)'
              : 'Imagen subida',
        },
      ],
    });
    if (!fromXml) return scan;

    // Con el XML no hay nada que leer con IA: el borrador sale del documento y
    // se empareja con proveedores y productos igual que una lectura normal.
    const page = scan.pages[0];
    if (page) {
      page.model = 'xml-dian';
      page.extractedAt = new Date();
    }
    scan.draft = fromXml;
    scan.status = 'extracted';
    await this.hydrateMatches(scan, fromXml);
    this.addHistory(
      scan,
      user,
      'extracted',
      `Leída del XML de la factura electrónica: ${contar(fromXml.lines.length, 'renglón', 'renglones')} con los datos exactos, sin IA`,
    );
    await this.persistir(scan, ['pages', 'draft', 'status', ...CAMPOS_EMPAREJADOS]);
    return scan;
  }

  // ─── Lectura ──────────────────────────────────────────────────────────────

  /**
   * Lee la factura con el modelo y deja el borrador listo para revisar.
   *
   * La imagen se vuelve a descargar del store en vez de conservarse en memoria
   * entre peticiones: así reintentar una lectura fallida no obliga a volver a
   * fotografiar, que es justo lo que pasa cuando el modelo se atraganta.
   */
  async extract(id: string, user: JwtUser): Promise<FacturaEscaneadaData> {
    const scan = await this.getOrFail(id, user);
    if (scan.status === 'applied') {
      throw new BadRequestException('Esta factura ya se aplicó');
    }
    const page = scan.pages[0];
    if (!page) throw new BadRequestException('La factura no tiene imagen');

    // Tope de costo: la subida pagó un escaneo y cubre unas pocas lecturas; las
    // siguientes gastan cuota del plan (402 si ya no queda), antes de llamar al
    // modelo. El contador sube con un $inc atómico y se decide con el valor que
    // devuelve la base: dos extract a la vez no pueden contar una sola.
    const lecturas = await this.scans.sumarLecturas(scan.id, 1);
    if ((lecturas ?? 0) > INVOICE_FREE_EXTRACTIONS) {
      try {
        const ctx = TenantContext.currentOrThrow();
        await this.businesses.consumeScan(ctx.businessId, ctx.plan);
      } catch (err) {
        // Sin cuota no hubo lectura: se devuelve el incremento.
        await this.scans.sumarLecturas(scan.id, -1);
        throw err;
      }
    }

    try {
      // Con texto del PDF no se usa visión: los caracteres ya son exactos y
      // reconocerlos otra vez solo puede introducir errores en los precios.
      const result = page.text
        ? await this.extractor.extractText(
            page.text.slice(0, INVOICE_TEXT_MAX_CHARS),
          )
        : await this.extractor.extract(...(await this.downloadArgs(page)));

      page.raw = result.raw;
      page.model = result.model;
      page.extractedAt = new Date();
      scan.draft = result.parsed;
      scan.status = 'extracted';
      scan.error = undefined;
      await this.hydrateMatches(scan, result.parsed);
      this.addHistory(
        scan,
        user,
        'extracted',
        `Leída ${page.text ? 'del texto del PDF' : 'por OCR'} con ${result.model} en ${result.ms} ms`,
      );
      await this.persistir(scan, CAMPOS_DE_LECTURA);
    } catch (err) {
      // Decisión: NO se revierte el $inc ni se devuelve el escaneo. No existe
      // un reembolso de cuota (BusinessService solo tiene consumeScan), y
      // revertir el contador sin reembolsar cobraría doble en el reintento; las
      // lecturas gratis (INVOICE_FREE_EXTRACTIONS) ya están pensadas para cubrir
      // fallos, y no contarlas dejaría reintentos fallidos ilimitados.
      const message = err instanceof Error ? err.message : String(err);
      scan.status = 'failed';
      scan.error = message;
      this.addHistory(scan, user, 'failed', message);
      await this.persistir(scan, CAMPOS_DE_LECTURA);
      throw err;
    }

    // Agrupación: si esta imagen es otra página de una factura ya leída, se
    // fusiona y se devuelve aquella.
    const sibling = await this.findSibling(scan, user);
    if (sibling) return this.mergeInto(sibling, scan, user);
    return scan;
  }

  /** Rellena proveedor y decisiones por línea con lo que se pudo emparejar. */
  private async hydrateMatches(
    scan: FacturaEscaneadaData,
    draft: ExtractedInvoice,
  ): Promise<void> {
    const supplier = await this.matching.matchSupplier(draft);
    scan.supplierMatch = supplier.mode;
    scan.supplierId = supplier.supplierId || undefined;
    scan.supplierDocNumber = draft.supplier.docNumber;
    scan.invoiceNumber = draft.invoice.number;

    const matches = await this.matching.matchLines(
      draft.lines,
      supplier.supplierId,
    );

    /*
     * Se propone cobrar en presentación cuando el producto emparejado la tiene
     * definida, porque el proveedor factura en lo que vende: "3 BULTOS HARINA",
     * no "75.000 G". Sin esta propuesta alguien tendría que acordarse de
     * marcarlo en cada factura, y el día que se le olvide entrarían 3 gramos de
     * harina al inventario.
     *
     * Sigue siendo una propuesta: la persona la ve en la pantalla de revisión y
     * la puede quitar, como todo lo demás de este módulo.
     */
    const conPresentacion = new Set<string>();
    for (const m of matches) {
      if (!m.productId) continue;
      const product = await this.products
        .getOrFail(m.productId)
        .catch(() => null);
      if (product?.purchaseUnit && product.purchaseFactor) {
        conPresentacion.add(m.productId);
      }
    }

    scan.lineDecisions = matches.map((m) => ({
      lineIndex: m.lineIndex,
      target: m.target,
      productId: m.productId || undefined,
      createProduct: m.createProduct,
      categoryId: undefined,
      // Con tamaño propio del renglón ("2.5KG") la cantidad va en unidades
      // del proveedor aunque la ficha no tenga presentación.
      inPurchaseUnits: Boolean(
        m.productId && (m.contenido || conPresentacion.has(m.productId)),
      ),
      contenido: m.contenido,
      contenidoFuente: m.contenidoFuente,
      matchedBy: m.matchedBy,
    }));
  }

  // ─── Agrupación de páginas ────────────────────────────────────────────────

  /**
   * Otra página de la misma factura: mismo NIT y mismo número, sin aplicar.
   *
   * Sin número de factura no se puede decidir (dos remisiones del mismo
   * proveedor el mismo día se fusionarían mal), así que en ese caso se deja
   * aparte y la persona une a mano desde la interfaz.
   */
  private async findSibling(
    scan: FacturaEscaneadaData,
    user: SedeScopeUser,
  ): Promise<FacturaEscaneadaData | null> {
    if (!scan.supplierDocNumber || !scan.invoiceNumber) return null;
    // Solo hermanas de la misma sede, o sin sede y a la vista de quien lee:
    // unirla con una de otra sede le devolvía a esta persona la factura ajena
    // completa (borrador, imágenes, historial) y luego le daba 404 (ítem 3.10).
    return this.scans.buscarHermana(scan, allowedSedeIds(user));
  }

  /** Une `source` a `target` como página adicional y borra el sobrante. */
  private async mergeInto(
    target: FacturaEscaneadaData,
    source: FacturaEscaneadaData,
    user: JwtUser,
  ): Promise<FacturaEscaneadaData> {
    const targetDraft = normalizeDraft(target.draft);
    const sourceDraft = normalizeDraft(source.draft);

    // Cada factura ya pagó su escaneo; la unión conserva el MAYOR contador de
    // lecturas con IA (no la suma, que castigaría unir dos facturas legítimas)
    // para que extract -> merge -> split no devuelva el contador a cero.
    target.extractions = Math.max(
      target.extractions ?? 0,
      source.extractions ?? 0,
    );
    // La unión no pierde la sede: si el destino no la tiene, toma la del origen.
    if (!target.sedeId && source.sedeId) target.sedeId = source.sedeId;
    target.pages.push(...source.pages);
    // Las líneas se concatenan; la cabecera y los totales se quedan con los de
    // la primera página, que es donde vienen impresos.
    targetDraft.lines = [...targetDraft.lines, ...sourceDraft.lines];
    target.draft = targetDraft;
    await this.hydrateMatches(target, targetDraft);
    this.addHistory(
      target,
      user,
      'merged',
      `Se añadió una página (${sourceDraft.lines.length} líneas más)`,
    );
    await this.scans.fijarLecturas(target.id, target.extractions);
    await this.persistir(target, ['sedeId', 'pages', 'draft', ...CAMPOS_EMPAREJADOS]);

    await this.scans.eliminar(source.id);
    return target;
  }

  /** Une a mano dos facturas que la agrupación automática no pudo relacionar. */
  async merge(
    id: string,
    sourceId: string,
    user: JwtUser,
  ): Promise<FacturaEscaneadaData> {
    const target = await this.getOrFail(id, user);
    const source = await this.getOrFail(sourceId, user);
    if (target.status === 'applied' || source.status === 'applied') {
      throw new BadRequestException('No se puede unir una factura ya aplicada');
    }
    return this.mergeInto(target, source, user);
  }

  /** Separa una página en una factura aparte (deshace una unión equivocada). */
  async split(
    id: string,
    pageIndex: number,
    user: JwtUser,
  ): Promise<FacturaEscaneadaData> {
    const scan = await this.getOrFail(id, user);
    if (scan.status === 'applied') {
      throw new BadRequestException(
        'No se puede separar una factura ya aplicada',
      );
    }
    const page = scan.pages[pageIndex];
    if (!page) throw new BadRequestException('Esa página no existe');
    if (scan.pages.length < 2) {
      throw new BadRequestException('La factura tiene una sola página');
    }

    scan.pages.splice(pageIndex, 1);
    this.addHistory(
      scan,
      user,
      'split',
      `Se separó la página ${pageIndex + 1}`,
    );
    await this.persistir(scan, ['pages']);

    return this.scans.crear({
      // Hereda la sede y las sedes de quien la subió: separar no la hace visible
      // a más gente que la original.
      sedeId: scan.sedeId,
      uploaderSedeIds: scan.uploaderSedeIds,
      pages: [page],
      status: 'uploaded',
      // Hereda el contador: separar una página no reinicia el tope de lecturas.
      extractions: scan.extractions ?? 0,
      createdByEmail: user.email,
      history: [
        {
          at: new Date(),
          userEmail: user.email,
          action: 'split',
          detail: 'Separada de otra factura',
        },
      ],
    });
  }

  // ─── Edición del borrador ─────────────────────────────────────────────────

  /**
   * Guarda las correcciones de la persona.
   *
   * Cada cambio queda en el historial con su valor anterior: si mañana el
   * inventario no cuadra, se puede ver qué se cambió a mano y qué venía del
   * modelo.
   */
  async update(
    id: string,
    dto: UpdateInvoiceScanDto,
    user: JwtUser,
  ): Promise<FacturaEscaneadaData> {
    const scan = await this.getOrFail(id, user);
    if (scan.status === 'applied') {
      throw new BadRequestException('Esta factura ya se aplicó');
    }

    if (dto.draft) {
      scan.draft = dto.draft as unknown as ExtractedInvoice;
      const draft = dto.draft as unknown as ExtractedInvoice;
      scan.supplierDocNumber = draft.supplier?.docNumber;
      scan.invoiceNumber = draft.invoice?.number;
      this.addHistory(
        scan,
        user,
        'edited',
        'Se editaron los datos de la factura',
      );
    }
    if (dto.supplierId !== undefined) {
      const previous = scan.supplierId?.toString();
      scan.supplierId = dto.supplierId || undefined;
      scan.supplierMatch = dto.supplierId ? 'manual' : 'unknown';
      if (previous !== dto.supplierId) {
        this.addHistory(scan, user, 'edited', 'Se cambió el proveedor');
      }
    }
    if (dto.sedeId !== undefined) {
      // Solo hacia una sede propia: mandarla a otra la sacaría de su alcance.
      if (dto.sedeId) assertSedeAccess(user, dto.sedeId);
      // Quitarle la sede la devolvería a la bandeja de la empresa: solo quien
      // ve todas las sedes puede hacerlo.
      if (!dto.sedeId && allowedSedeIds(user) !== null) {
        throw new ForbiddenException(
          'Elige una de tus sedes para esta factura.',
        );
      }
      scan.sedeId = dto.sedeId || undefined;
      this.addHistory(scan, user, 'edited', 'Se cambió la sede de destino');
    }
    if (dto.lineDecisions) {
      // Si el contenido no cambió, conserva de dónde salió (aprendido o leído);
      // si la persona lo escribió, pasa a 'manual'.
      const previas = new Map(scan.lineDecisions.map((x) => [x.lineIndex, x]));
      const fuente = (lineIndex: number, contenido?: number) => {
        if (!contenido) return undefined;
        const previa = previas.get(lineIndex);
        return previa?.contenido === contenido
          ? previa.contenidoFuente
          : 'manual';
      };
      scan.lineDecisions = dto.lineDecisions.map((d) => ({
        lineIndex: d.lineIndex,
        target: d.target,
        productId: d.productId || undefined,
        createProduct: d.createProduct ?? false,
        categoryId: d.categoryId || undefined,
        inPurchaseUnits: d.inPurchaseUnits ?? false,
        contenido: d.contenido,
        contenidoFuente: fuente(d.lineIndex, d.contenido),
        expiresAt: d.expiresAt || undefined,
        newProduct: d.newProduct
          ? {
              ...d.newProduct,
              categoryId: d.newProduct.categoryId || undefined,
            }
          : undefined,
        // La pantalla marca 'manual' las líneas que la persona tocó; las demás
        // conservan cómo las emparejó el sistema.
        matchedBy: d.matchedBy ?? 'manual',
      }));
      this.addHistory(
        scan,
        user,
        'edited',
        'Se ajustó el destino de las líneas',
      );
    }
    scan.status = scan.status === 'failed' ? 'extracted' : scan.status;
    await this.persistir(scan, [
      'draft',
      'supplierDocNumber',
      'invoiceNumber',
      'supplierId',
      'supplierMatch',
      'sedeId',
      'lineDecisions',
      'status',
    ]);
    return scan;
  }

  // ─── Aplicación ───────────────────────────────────────────────────────────

  /**
   * Lleva la factura aprobada al sistema.
   *
   * El orden es proveedor → productos → compra → gastos, y **cada paso se
   * guarda antes del siguiente**. No hay transacción global (cada servicio trae
   * la suya), así que la garantía real es que un reintento no duplica: lo ya
   * hecho queda anotado en `appliedTo` y se salta.
   */
  async apply(
    id: string,
    user: JwtUser,
    opts: { paymentMethod?: FinancePaymentMethod } = {},
  ): Promise<FacturaEscaneadaData> {
    const scan = await this.getOrFail(id, user);
    if (scan.status === 'applied') return scan;

    const draft = normalizeDraft(scan.draft);
    const plan = this.planApplication(scan, draft);
    await this.exigirVencimientos(plan.inventory);

    // 1. Proveedor.
    if (!scan.appliedTo.supplierId) {
      const supplierId = await this.resolveSupplier(scan, draft);
      scan.appliedTo.supplierId = supplierId;
      scan.supplierId = scan.appliedTo.supplierId;
      await this.persistir(scan, ['appliedTo', 'supplierId']);
    }
    const supplierId = scan.appliedTo.supplierId;
    const supplierName =
      draft.supplier.name ?? (await this.suppliers.getOrFail(supplierId)).name;

    // 2. Productos que no existían. La ficha llega completa y revisada (lo
    //    exige `planApplication`), así que se crean EXACTAMENTE con lo que la
    //    persona confirmó: nada se rellena con lo que leyó la foto.
    for (const item of plan.inventory) {
      if (item.productId) continue;
      const nuevo = item.newProduct ?? {};
      const created = await this.products.create({
        sku: item.sku,
        name: (nuevo.name ?? item.line.description).trim(),
        unit: nuevo.unit ?? 'und',
        categoryId: nuevo.categoryId,
        supplierId,
        supplier: supplierName,
        cost: nuevo.cost ?? item.unitCost,
        salePrice: nuevo.notSold ? undefined : nuevo.salePrice,
        minStock: nuevo.minStock,
        barcode: nuevo.barcode || undefined,
        itemType: nuevo.itemType,
        // Cómo se compra, tal como se escribió en la ficha de la revisión. El
        // producto nace ya con su presentación, así que el renglón de abajo
        // puede entrar en bultos y el inventario convierte solo.
        purchaseUnit: nuevo.purchaseUnit || undefined,
        purchaseFactor: nuevo.purchaseUnit ? nuevo.purchaseFactor : undefined,
      });
      item.productId = created.id as string;
      scan.appliedTo.createdProductIds.push(item.productId);
      const decision = scan.lineDecisions.find(
        (d) => d.lineIndex === item.lineIndex,
      );
      if (decision) {
        decision.productId = item.productId;
        decision.createProduct = false;
      }
      await this.persistir(scan, ['appliedTo', 'lineDecisions']);
    }

    // 3. Compra: orden + recepción. Reusa todo el circuito ya probado (stock,
    //    lotes, kardex, cuenta por pagar y asiento contable).
    if (plan.inventory.length > 0 && !scan.appliedTo.purchaseOrderId) {
      const issueDate = draft.invoice.issueDate ?? todayLocal();
      const order = await this.purchasing.create(
        {
          sedeId: plan.sedeId,
          supplierId,
          supplierName,
          issueDate,
          lines: plan.inventory.map((item) => ({
            productId: item.productId,
            description: item.line.description,
            qty: item.qty,
            unitCost: item.unitCost,
            inPurchaseUnits: item.inPurchaseUnits || undefined,
            purchaseFactor:
              item.inPurchaseUnits && item.contenido
                ? item.contenido
                : undefined,
            taxCode: taxCodeForRate(item.line.ivaRate),
          })),
          note: `Factura ${draft.invoice.number ?? 'sin número'} · cargada por foto`,
          send: true,
        },
        user,
      );
      scan.appliedTo.purchaseOrderId = order.id as string;
      await this.persistir(scan, ['appliedTo']);
    }

    // 3b. Recepción. Va aparte de la creación de la orden: si falló a la
    //     primera (un perecedero sin vencimiento, un corte), el reintento
    //     encuentra la orden ya creada y antes se saltaba también esto, así que
    //     la factura quedaba "aplicada" sin que entrara nada al inventario.
    //     Se recibe lo PENDIENTE de cada renglón: si la vez anterior entraron
    //     unos y otro falló, el reintento completa ese y no repite los demás.
    if (plan.inventory.length > 0 && scan.appliedTo.purchaseOrderId) {
      const order = await this.purchasing.get(
        scan.appliedTo.purchaseOrderId,
        user,
      );
      const pendientes = plan.inventory
        .map((item, index) => ({
          lineIndex: index,
          // La orden se creó con estas mismas cantidades, renglón por renglón.
          qty: item.qty - (order.lines[index]?.qtyReceived ?? 0),
          expiresAt: item.expiresAt,
        }))
        .filter((l) => l.qty > 0);
      if (pendientes.length > 0) {
        const issueDate = draft.invoice.issueDate ?? todayLocal();
        await this.purchasing.receive(
          order.id as string,
          {
            date: issueDate,
            lines: pendientes,
            generatePayable: draft.invoice.paymentTerms !== 'contado',
            // De contado se acredita el medio real (Caja o Bancos), no uno fijo.
            paymentMethod:
              draft.invoice.paymentTerms === 'contado'
                ? opts.paymentMethod
                : undefined,
            dueDate: draft.invoice.dueDate,
            docNumber: draft.invoice.number,
            note: 'Recepción automática desde factura escaneada',
          },
          user,
        );
      }
    }

    // 4. Gastos (lo que no es mercancía).
    if (plan.expenses.length > 0 && scan.appliedTo.expenseIds.length === 0) {
      for (const item of plan.expenses) {
        const expense = await this.finance.createExpense(
          {
            sedeId: plan.sedeId,
            categoryId: item.categoryId,
            concept: item.line.description,
            amount: item.amount,
            date: draft.invoice.issueDate ?? todayLocal(),
            status:
              draft.invoice.paymentTerms === 'contado' ? 'paid' : 'payable',
            paymentMethod:
              draft.invoice.paymentTerms === 'contado'
                ? opts.paymentMethod
                : undefined,
            supplierId,
            supplierName,
            note: `Factura ${draft.invoice.number ?? 'sin número'}`,
          },
          user,
        );
        scan.appliedTo.expenseIds.push(expense.id as string);
      }
      await this.persistir(scan, ['appliedTo']);
    }

    // 5. Aprender los alias para que la próxima factura se empareje sola.
    for (const item of plan.inventory) {
      if (!item.productId) continue;
      await this.matching
        .rememberAlias(
          supplierId,
          item.line.description,
          item.productId,
          item.inPurchaseUnits ? item.contenido : undefined,
        )
        .catch(() => undefined);
    }

    scan.status = 'applied';
    this.addHistory(
      scan,
      user,
      'applied',
      `${contar(plan.inventory.length, 'línea')} al inventario y ${plan.expenses.length} a gastos`,
    );
    await this.persistir(scan, ['status']);
    return scan;
  }

  /**
   * Registra la factura ENTERA como un solo gasto, sin pasar por inventario.
   *
   * Es para lo que no es mercancía de punta a punta —servicios, arriendo,
   * mantenimiento, papelería—. Renglón por renglón habría que marcar "a gasto"
   * y elegir categoría en cada línea del mismo papel; aquí se piden una vez los
   * datos del gasto y sus impuestos.
   *
   * Mismas garantías que `apply`: todo se valida antes de crear nada, cada paso
   * se guarda antes del siguiente y lo creado queda en `appliedTo`, así que un
   * reintento no duplica.
   */
  async applyAsExpense(
    id: string,
    dto: ApplyAsExpenseDto,
    user: JwtUser,
  ): Promise<FacturaEscaneadaData> {
    const scan = await this.getOrFail(id, user);
    if (scan.status === 'applied') return scan;
    // Antes de crear el proveedor: la sede del gasto tiene que ser propia.
    assertSedeAccess(user, dto.sedeId);
    const draft = normalizeDraft(scan.draft);

    const amount = cop(dto.amount);
    const taxAmount = cop(dto.taxAmount ?? 0);
    const withholdingAmount = cop(dto.withholdingAmount ?? 0);
    const total = amount + taxAmount;
    if (total <= 0) {
      throw new BadRequestException(
        'El gasto no tiene valor. Completa la base antes de aplicar.',
      );
    }
    if (withholdingAmount > total) {
      throw new BadRequestException(
        'Las retenciones no pueden superar el total de la factura.',
      );
    }
    if (dto.status === 'paid' && !dto.paymentMethod) {
      throw new BadRequestException(
        'Indica con qué se pagó la factura: define si sale de caja o de bancos.',
      );
    }
    if (dto.status === 'payable' && dto.dueDate && dto.dueDate < dto.date) {
      throw new BadRequestException(
        'El vencimiento no puede ser anterior a la fecha de la factura.',
      );
    }
    if (!scan.supplierId && !draft.supplier.name) {
      throw new BadRequestException(
        'Elige el proveedor o completa su nombre para poder crearlo.',
      );
    }
    scan.sedeId = dto.sedeId;

    // 1. Proveedor.
    if (!scan.appliedTo.supplierId) {
      const supplierId = await this.resolveSupplier(scan, draft);
      scan.appliedTo.supplierId = supplierId;
      scan.supplierId = scan.appliedTo.supplierId;
      await this.persistir(scan, ['appliedTo', 'supplierId', 'sedeId']);
    }
    const supplierId = scan.appliedTo.supplierId;
    const supplierName =
      draft.supplier.name ?? (await this.suppliers.getOrFail(supplierId)).name;
    const invoiceLabel = `Factura ${draft.invoice.number ?? 'sin número'}`;

    // 2. El gasto, con su IVA y sus retenciones: de ahí sale el asiento.
    if (scan.appliedTo.expenseIds.length === 0) {
      const expense = await this.finance.createExpense(
        {
          sedeId: dto.sedeId,
          categoryId: dto.categoryId,
          concept: dto.concept,
          amount,
          taxAmount,
          withholdingAmount,
          date: dto.date,
          status: dto.status,
          paymentMethod: dto.status === 'paid' ? dto.paymentMethod : undefined,
          supplierId,
          supplierName,
          note: [`${invoiceLabel} · cargada por foto`, dto.note?.trim()]
            .filter(Boolean)
            .join(' · ')
            .slice(0, 500),
        },
        user,
      );
      scan.appliedTo.expenseIds.push(expense.id as string);
      await this.persistir(scan, ['appliedTo', 'sedeId']);
    }

    // 3. A crédito, la deuda con su vencimiento. Sin esto no aparecería en
    //    cuentas por pagar ni en la proyección de caja, que leen de ahí. Es
    //    por el NETO: lo retenido no se le paga al proveedor.
    if (dto.status === 'payable' && !scan.appliedTo.payableId) {
      const payable = await this.finance.createPayable(
        {
          sedeId: dto.sedeId,
          supplierId,
          supplierName,
          categoryId: dto.categoryId,
          docNumber: draft.invoice.number,
          issueDate: dto.date,
          dueDate: dto.dueDate,
          amount: total - withholdingAmount,
          note: `${invoiceLabel} · aplicada como gasto`,
        },
        user,
      );
      scan.appliedTo.payableId = payable.id as string;
      await this.persistir(scan, ['appliedTo', 'sedeId']);
    }

    scan.status = 'applied';
    this.addHistory(
      scan,
      user,
      'applied',
      `Registrada completa como gasto por $${total.toLocaleString('es-CO')}` +
        (dto.status === 'payable' ? ' (por pagar)' : ' (pagada)'),
    );
    await this.persistir(scan, ['status', 'sedeId']);
    return scan;
  }

  /**
   * Valida y arma lo que hay que crear, ANTES de tocar nada.
   *
   * Se hace en un paso aparte para que una factura con un renglón mal quede
   * rechazada entera y con un mensaje concreto, en vez de aplicarse a medias.
   */
  /**
   * Los perecederos piden vencimiento, y se comprueba ANTES de crear nada: el
   * inventario lo exige al recibir, y descubrirlo después de crear la orden
   * de compra dejaba la factura a medias.
   */
  private async exigirVencimientos(
    items: { productId?: string; line: ExtractedLine; expiresAt?: string }[],
  ): Promise<void> {
    const faltan: string[] = [];
    for (const item of items) {
      if (!item.productId || item.expiresAt) continue;
      const product = await this.products
        .getOrFail(item.productId)
        .catch(() => null);
      if (product?.perishable) faltan.push(`"${item.line.description}"`);
    }
    if (faltan.length > 0) {
      throw new BadRequestException(
        `Escribe la fecha de vencimiento de ${faltan.join(', ')}: es perecedero y el inventario la necesita para el lote.`,
      );
    }
  }

  private planApplication(scan: FacturaEscaneadaData, draft: ExtractedInvoice) {
    const decisions = new Map(scan.lineDecisions.map((d) => [d.lineIndex, d]));
    const inventory: {
      lineIndex: number;
      line: ExtractedLine;
      qty: number;
      unitCost: number;
      productId?: string;
      sku: string;
      newProduct?: BorradorProductoNuevoData;
      /** La cantidad viene en bultos/cajas y no en la unidad de consumo. */
      inPurchaseUnits: boolean;
      /** Tamaño propio de este renglón (manda sobre la ficha). */
      contenido?: number;
      /** Vencimiento del lote (perecederos). */
      expiresAt?: string;
    }[] = [];
    const expenses: {
      line: ExtractedLine;
      amount: number;
      categoryId: string;
    }[] = [];

    draft.lines.forEach((line, lineIndex) => {
      const decision = decisions.get(lineIndex);
      const target = decision?.target ?? 'ignore';
      const label = `"${line.description}"`;

      if (target === 'inventory') {
        if (!qtyFitsPurchaseLine(line.qty)) {
          throw new BadRequestException(
            `La línea ${label} necesita una cantidad entera para entrar al inventario. Ajústala o pásala a gasto.`,
          );
        }
        const unitCost = line.unitCost ?? unitFromTotal(line);
        if (unitCost === undefined) {
          throw new BadRequestException(
            `La línea ${label} no tiene valor unitario. Complétalo antes de aplicar.`,
          );
        }
        // Un unitario que no cuadra con el total del renglón es casi siempre
        // una lectura con los separadores cambiados. Pasó: "11,619.05" entró
        // como 11.619.050 e infló una compra ×1000. Mejor frenar aquí que
        // meter millones al inventario y a la caja.
        if (!unitCostMatchesTotal(line, unitCost)) {
          throw new BadRequestException(
            `El valor unitario de ${label} ($${cop(unitCost).toLocaleString('es-CO')}) no cuadra con el total del renglón ($${cop(line.lineTotal ?? 0).toLocaleString('es-CO')}). Revisa los dos antes de aplicar.`,
          );
        }
        const newProduct = decision?.newProduct;
        // Un producto nuevo se crea SOLO con su ficha completa y revisada. Lo
        // que la foto leyó puede venir mal —un SKU inventado, una unidad
        // equivocada, un costo con los separadores cambiados— y un producto mal
        // creado se queda para siempre en el catálogo. La persona completa lo
        // que falta y confirma uno por uno los datos leídos; aquí se verifica
        // por si alguien se salta la pantalla.
        if (!decision?.productId) {
          const missing = newProductMissing(newProduct);
          if (missing.length > 0) {
            throw new BadRequestException(
              `Completa y revisa la ficha del producto nuevo ${label} antes de aplicar: falta ${missing.join(', ')}.`,
            );
          }
        }
        const sku = (newProduct?.sku ?? '').trim().toUpperCase();
        inventory.push({
          lineIndex,
          line,
          qty: line.qty as number,
          unitCost: cop(unitCost),
          productId: decision?.productId,
          sku,
          newProduct,
          // La cantidad puede venir en bultos si hay de dónde sacar cuánto
          // trae uno: el producto ya emparejado, o la presentación que la
          // persona acaba de escribir en la ficha del producto nuevo. El
          // producto se crea antes que la orden de compra (paso 2 antes del
          // 3), así que para cuando la compra lo consulte ya la tiene.
          inPurchaseUnits: Boolean(
            decision?.inPurchaseUnits &&
            (decision?.productId ||
              (newProduct?.purchaseUnit &&
                (newProduct?.purchaseFactor ?? 0) > 0)),
          ),
          contenido: decision?.contenido || undefined,
          expiresAt: decision?.expiresAt || undefined,
        });
        return;
      }

      if (target === 'expense') {
        if (!decision?.categoryId) {
          throw new BadRequestException(
            `Elige la categoría de gasto de la línea ${label}.`,
          );
        }
        const amount = line.lineTotal ?? totalFromUnit(line);
        if (amount === undefined) {
          throw new BadRequestException(
            `La línea ${label} no tiene valor. Complétalo antes de aplicar.`,
          );
        }
        expenses.push({
          line,
          amount: cop(amount),
          categoryId: decision.categoryId,
        });
      }
    });

    if (inventory.length === 0 && expenses.length === 0) {
      throw new BadRequestException(
        'No hay ninguna línea marcada para inventario ni para gastos.',
      );
    }
    const sedeId = scan.sedeId;
    if (!sedeId) {
      throw new BadRequestException('Elige la sede a la que entra la factura.');
    }
    if (!scan.supplierId && !draft.supplier.name) {
      throw new BadRequestException(
        'Elige el proveedor o completa su nombre para poder crearlo.',
      );
    }
    return { inventory, expenses, sedeId };
  }

  /** Proveedor existente, o creado con lo leído en la factura. */
  private async resolveSupplier(
    scan: FacturaEscaneadaData,
    draft: ExtractedInvoice,
  ): Promise<string> {
    if (scan.supplierId) return scan.supplierId;

    const docNumber = draft.supplier.docNumber;
    const docType = draft.supplier.docType ?? 'NIT';
    if (docNumber) {
      const existing = await this.suppliers.findByDocNumber(docType, docNumber);
      if (existing) return existing.id as string;
    }
    const created = await this.suppliers.create({
      name: draft.supplier.name as string,
      docType,
      // Sin NIT legible se guarda un marcador: el proveedor se crea igual (para
      // no bloquear la carga) y queda evidente que hay que completarlo.
      docNumber: docNumber ?? `SIN-NIT-${Date.now()}`,
      phone: draft.supplier.phone,
      address: draft.supplier.address,
      city: draft.supplier.city,
    });
    return created.id as string;
  }

  // ─── Consulta y descarte ──────────────────────────────────────────────────

  /**
   * Con `user`, quien no ve todas las sedes solo ve las facturas de las suyas
   * y las que aún no tienen sede (la bandeja de entrada es de la empresa).
   * Ítem 3.10: antes se veían las facturas de proveedor de todas las sedes.
   */
  list(
    status?: InvoiceScanStatus,
    user?: SedeScopeUser,
  ): Promise<FacturaEscaneadaData[]> {
    return this.scans.listar({ status, sedeIds: user ? allowedSedeIds(user) : null });
  }

  /** Con `user`, la de una sede ajena da 404, igual que si no existiera. */
  async getOrFail(
    id: string,
    user?: SedeScopeUser,
  ): Promise<FacturaEscaneadaData> {
    const scan = await this.scans.buscarPorId(id);
    if (!scan || (user && !this.visiblePara(scan, user))) {
      throw new NotFoundException('Factura no encontrada');
    }
    return scan;
  }

  /**
   * Con sede: quien la tenga. Sin sede: el Dueño o sede.view_all, y quien
   * comparta sede con quien la subió. Las viejas, sin uploaderSedeIds, siguen
   * visibles para todos como antes.
   */
  private visiblePara(scan: FacturaEscaneadaData, user: SedeScopeUser): boolean {
    if (scan.sedeId) return hasSedeAccess(user, scan.sedeId);
    const sedes = allowedSedeIds(user);
    if (sedes === null || !scan.uploaderSedeIds) return true;
    return scan.uploaderSedeIds.some((id) => sedes.includes(id));
  }

  /** Sede inicial de una subida y las sedes de quien la sube. */
  private sedeDeOrigen(user: SedeScopeUser): {
    sedeId?: string;
    uploaderSedeIds: string[];
  } {
    const propias = (user.sedeIds ?? []).filter(esIdValido);
    return {
      sedeId: propias.length === 1 ? propias[0] : undefined,
      uploaderSedeIds: propias,
    };
  }

  /** Descarta la factura y borra sus imágenes del store. */
  async discard(id: string, user: JwtUser): Promise<void> {
    const scan = await this.getOrFail(id, user);
    if (scan.status === 'applied') {
      throw new BadRequestException(
        'Esta factura ya se aplicó: no se puede descartar.',
      );
    }
    const archivos = scan.pages.map((p) => ({
      pathname: p.imagePathname,
      privado: Boolean(p.privada),
    }));
    scan.status = 'discarded';
    this.addHistory(scan, user, 'discarded', 'Descartada');
    await this.persistir(scan, ['status']);
    for (const { pathname, privado } of archivos) {
      await this.storage.remove(pathname, { privado });
    }
  }

  /**
   * La factura tal como sale por el API: cada página del bucket privado lleva
   * en `imageUrl` una URL firmada que vence (ítem 3.8). Las subidas antes
   * conservan su URL pública. Se firma todo el listado en una sola llamada.
   */
  async conUrlsFirmadas(
    scans: FacturaEscaneadaData[],
  ): Promise<FacturaEscaneadaData[]> {
    // Copias: la firma no debe tocar lo que entregó el repositorio.
    const planos = scans.map((s) => ({ ...s, pages: s.pages.map((p) => ({ ...p })) }));
    const privadas = planos.flatMap((s) =>
      s.pages.filter((p) => p.privada).map((p) => p.imagePathname),
    );
    const firmadas = await this.storage.firmarUrls(privadas);
    for (const scan of planos) {
      for (const page of scan.pages) {
        if (page.privada) page.imageUrl = firmadas[page.imagePathname];
      }
    }
    return planos;
  }

  // ─── Utilidades ───────────────────────────────────────────────────────────

  private addHistory(
    scan: FacturaEscaneadaData,
    user: JwtUser,
    action: ScanAction,
    detail?: string,
  ): void {
    const entrada: HistorialData = {
      at: new Date(),
      userEmail: user.email,
      action,
      detail,
    };
    scan.history.push(entrada);
    const pendientes = this.historialNuevo.get(scan) ?? [];
    pendientes.push(entrada);
    this.historialNuevo.set(scan, pendientes);
  }

  /**
   * Escribe SOLO esos campos de la factura (y el historial agregado desde el
   * último guardado). No se reescribe el documento entero: el contador de
   * lecturas lo sube una operación atómica aparte y un guardado completo lo
   * pisaría con el valor viejo.
   */
  private async persistir(
    scan: FacturaEscaneadaData,
    campos: readonly (keyof CambiosFactura)[],
  ): Promise<void> {
    const cambios: Record<string, unknown> = {};
    for (const campo of campos) cambios[campo] = scan[campo];
    await this.scans.actualizar(
      scan.id,
      cambios as CambiosFactura,
      this.historialNuevo.get(scan) ?? [],
    );
    this.historialNuevo.delete(scan);
  }

  /**
   * Argumentos de `extract` a partir de la imagen guardada. La privada se baja
   * con la llave del servidor; la vieja, por su URL pública.
   */
  private async downloadArgs(page: PaginaData): Promise<[Buffer, string]> {
    const { buffer, mimetype } = page.privada
      ? await this.storage.descargarPrivado(page.imagePathname)
      : await this.download(page.imageUrl ?? '');
    return [buffer, mimetype];
  }

  /** Descarga la imagen guardada para poder releerla sin volver a subirla. */
  private async download(
    url: string,
  ): Promise<{ buffer: Buffer; mimetype: string }> {
    const response = await fetch(url);
    if (!response.ok) {
      this.logger.error(
        `No se pudo descargar la imagen ${url}: ${response.status}`,
      );
      throw new BadRequestException(
        'No se pudo recuperar la imagen de la factura',
      );
    }
    const mimetype = response.headers.get('content-type') ?? 'image/jpeg';
    return { buffer: Buffer.from(await response.arrayBuffer()), mimetype };
  }
}

/** Valor unitario deducido del total de la línea, si el modelo no lo leyó. */
function unitFromTotal(line: ExtractedLine): number | undefined {
  if (line.lineTotal === undefined || !line.qty) return undefined;
  return line.lineTotal / line.qty;
}

/**
 * ¿El unitario por la cantidad cuadra con el total del renglón?
 *
 * La holgura es amplia a propósito: el total puede traer IVA (hasta 19%) o
 * descuentos. Solo se frena un desfase de más de tres veces, que es lo que
 * deja un separador mal leído (×1000 o ÷1000).
 */
function unitCostMatchesTotal(line: ExtractedLine, unitCost: number): boolean {
  if (!line.lineTotal || !line.qty) return true;
  const ratio = (unitCost * line.qty) / line.lineTotal;
  return ratio > 1 / 3 && ratio < 3;
}

/** Total de la línea deducido del unitario. */
function totalFromUnit(line: ExtractedLine): number | undefined {
  if (line.unitCost === undefined) return undefined;
  return line.unitCost * (line.qty ?? 1);
}

/** Fecha de hoy en Colombia (UTC-5), en YYYY-MM-DD. */
function todayLocal(): string {
  return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
}
