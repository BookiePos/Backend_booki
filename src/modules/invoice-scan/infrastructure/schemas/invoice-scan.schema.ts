import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  INVOICE_SCAN_STATUSES,
  InvoiceScanStatus,
  LINE_TARGETS,
  LineTarget,
  SCAN_ACTIONS,
  ScanAction,
} from '../../domain/invoice-scan.constants';

export type InvoiceScanDocument = HydratedDocument<InvoiceScan>;

/** Una foto de la factura. Una factura de dos hojas tiene dos páginas. */
@Schema({ _id: false })
export class ScanPage {
  /**
   * URL pública. Solo la tienen las facturas subidas antes del bucket privado
   * (ítem 3.8); las nuevas no guardan URL y el API firma una al responder.
   */
  @Prop()
  imageUrl?: string;

  /** Ruta en el store, necesaria para leer, firmar y borrar el archivo. */
  @Prop({ required: true })
  imagePathname!: string;

  /** El archivo está en el bucket privado. */
  @Prop()
  privada?: boolean;

  /**
   * Capa de texto del PDF, cuando la traía.
   *
   * Su sola presencia decide el camino de lectura: con texto exacto no hace
   * falta reconocer caracteres con un modelo de visión, que es donde se cuelan
   * los errores en los precios.
   */
  @Prop()
  text?: string;

  /** Respuesta cruda del modelo, tal cual llegó. */
  @Prop({ type: Object })
  raw?: unknown;

  @Prop()
  model?: string;

  @Prop()
  extractedAt?: Date;
}
export const ScanPageSchema = SchemaFactory.createForClass(ScanPage);

/**
 * Datos para crear el producto que la factura trae y el inventario no tiene.
 *
 * Se guardan en la decisión de la línea —y no se inventan al aplicar— porque
 * un SKU generado a la brava queda para siempre en el catálogo: la persona lo
 * revisa antes, con lo que la factura ya dio prellenado.
 */
@Schema({ _id: false })
export class NewProductDraft {
  @Prop({ trim: true, uppercase: true })
  sku?: string;

  @Prop({ trim: true })
  name?: string;

  @Prop({ trim: true })
  unit?: string;

  @Prop({ type: Types.ObjectId, ref: 'ProductCategory' })
  categoryId?: Types.ObjectId;

  @Prop({ min: 0 })
  cost?: number;

  /** Sin precio de venta el producto entra al inventario pero no al POS. */
  @Prop({ min: 0 })
  salePrice?: number;

  @Prop({ trim: true })
  barcode?: string;

  @Prop({ min: 0 })
  minStock?: number;

  /**
   * Producto (se compra y se guarda) o Montaje (se arma con otros y lleva
   * lotes). De una foto no se puede saber: lo elige la persona antes de
   * aplicar, porque decide cómo lo trata el inventario desde el primer día.
   */
  @Prop({ type: String })
  itemType?: 'ingredient' | 'product' | 'assembly';

  /**
   * Cómo llega del proveedor —"bulto", "caja", "bolsa"— y cuánto trae en
   * unidades de consumo. Van juntos o no van: lo valida `normalizePurchase`
   * al crear el producto, igual que en la ficha de inventario.
   */
  @Prop({ trim: true })
  purchaseUnit?: string;

  @Prop({ min: 0 })
  purchaseFactor?: number;

  /** No se vende en el POS (un insumo): no necesita precio de venta. */
  @Prop()
  notSold?: boolean;

  /**
   * La persona revisó uno por uno, contra la factura, los datos que venían
   * prellenados. Sin esto el producto no se crea al aplicar.
   */
  @Prop()
  reviewed?: boolean;
}
export const NewProductDraftSchema =
  SchemaFactory.createForClass(NewProductDraft);

/** Qué hacer con un renglón de la factura al aplicarla. */
@Schema({ _id: false })
export class LineDecision {
  @Prop({ required: true })
  lineIndex!: number;

  @Prop({ required: true, enum: [...LINE_TARGETS], default: 'inventory' })
  target!: LineTarget;

  /** Producto de inventario con el que se emparejó (si target = inventory). */
  @Prop({ type: Types.ObjectId, ref: 'Product' })
  productId?: Types.ObjectId;

  /** true = al aplicar hay que crear el producto porque no existe. */
  @Prop({ default: false })
  createProduct!: boolean;

  /** Categoría de gasto (si target = expense). */
  @Prop({ type: Types.ObjectId, ref: 'FinanceCategory' })
  categoryId?: Types.ObjectId;

  /** Datos del producto a crear (solo si `createProduct`). */
  @Prop({ type: NewProductDraftSchema })
  newProduct?: NewProductDraft;

  /**
   * La cantidad de la factura viene en la PRESENTACIÓN de compra del producto
   * —"3 BULTOS HARINA"— y no en la unidad en que se consume.
   *
   * Se PROPONE en true cuando el producto emparejado tiene presentación
   * definida, porque el proveedor factura en lo que vende. Pero es una
   * propuesta: la persona la ve y la puede quitar antes de aplicar, igual que
   * todo lo demás de esta pantalla.
   */
  @Prop({ default: false })
  inPurchaseUnits!: boolean;

  /**
   * Cuánto trae UNA unidad de este renglón, en la unidad de consumo del
   * insumo: "AZUCAR MORENA 2.5KG" son 2.500 g. Manda sobre la presentación de
   * la ficha, porque el tamaño es de lo que vende ESTE proveedor. Sale del
   * nombre aprendido, o se lee del texto, y la persona lo confirma.
   */
  @Prop()
  contenido?: number;

  /** De dónde salió: 'alias' (ya confirmado), 'texto' (leído, por confirmar) o 'manual'. */
  @Prop()
  contenidoFuente?: string;

  /**
   * Vencimiento del lote (YYYY-MM-DD). Obligatorio si el insumo es
   * perecedero: sin él la entrada al inventario se rechaza, y antes eso pasaba
   * DESPUÉS de crear la orden de compra, dejando la factura a medias.
   */
  @Prop()
  expiresAt?: string;

  /** Cómo se emparejó: alias | barcode | sku | name | manual | none. */
  @Prop()
  matchedBy?: string;
}
export const LineDecisionSchema = SchemaFactory.createForClass(LineDecision);

/** Entrada del historial de la factura. */
@Schema({ _id: false })
export class ScanHistoryEntry {
  @Prop({ required: true, default: () => new Date() })
  at!: Date;

  @Prop()
  userEmail?: string;

  @Prop({ required: true, enum: [...SCAN_ACTIONS] })
  action!: ScanAction;

  /** Texto legible de qué pasó ("costo unitario: 1.200 → 1.250"). */
  @Prop()
  detail?: string;
}
export const ScanHistoryEntrySchema =
  SchemaFactory.createForClass(ScanHistoryEntry);

/** Lo que se creó al aplicar. Sirve para no repetir pasos si un reintento falla. */
@Schema({ _id: false })
export class AppliedRefs {
  @Prop({ type: Types.ObjectId, ref: 'Supplier' })
  supplierId?: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'PurchaseOrder' })
  purchaseOrderId?: Types.ObjectId;

  @Prop({ type: [Types.ObjectId], default: [] })
  expenseIds!: Types.ObjectId[];

  @Prop({ type: [Types.ObjectId], default: [] })
  createdProductIds!: Types.ObjectId[];

  /** Cuenta por pagar de una factura aplicada como gasto a crédito. */
  @Prop({ type: Types.ObjectId, ref: 'FinancePayable' })
  payableId?: Types.ObjectId;
}
export const AppliedRefsSchema = SchemaFactory.createForClass(AppliedRefs);

/**
 * Una factura de compra escaneada.
 *
 * **Un documento = una factura**, no una foto: varias fotos de la misma factura
 * se agrupan en `pages` (por eso subir tres fotos puede dar dos facturas).
 *
 * El `draft` es el borrador editable: sale del modelo y lo corrige la persona.
 * Nada llega al inventario ni a la contabilidad hasta que alguien aprueba.
 */
@Schema({ timestamps: true, collection: 'invoice_scans' })
export class InvoiceScan {
  @Prop({ type: [ScanPageSchema], default: [] })
  pages!: ScanPage[];

  @Prop({
    required: true,
    enum: [...INVOICE_SCAN_STATUSES],
    default: 'uploaded',
  })
  status!: InvoiceScanStatus;

  /** Lecturas con IA hechas a esta factura (tope de costo, ver INVOICE_FREE_EXTRACTIONS). */
  @Prop({ default: 0 })
  extractions?: number;

  /** Borrador normalizado (estructura `ExtractedInvoice`), editable. */
  @Prop({ type: Object })
  draft?: unknown;

  /**
   * NIT y número de factura desnormalizados desde el borrador. Están fuera del
   * `draft` para poder indexarlos: son la clave con la que se agrupan las
   * páginas y con la que se impide cargar dos veces la misma factura.
   */
  @Prop({ trim: true })
  supplierDocNumber?: string;

  @Prop({ trim: true })
  invoiceNumber?: string;

  @Prop({ type: Types.ObjectId, ref: 'Supplier' })
  supplierId?: Types.ObjectId;

  /** matched (por NIT) | manual (lo eligió el usuario) | new (hay que crearlo) | unknown. */
  @Prop({ default: 'unknown' })
  supplierMatch!: string;

  /** Sede a la que entra la mercancía. */
  @Prop({ type: Types.ObjectId, ref: 'Sede' })
  sedeId?: Types.ObjectId;

  /**
   * Sedes de quien subió la factura (ítem 3.10). Mientras no tenga `sedeId`,
   * solo la ven el Dueño, `sede.view_all` y quienes compartan sede con quien
   * la subió. `default: undefined` a propósito: las facturas viejas no lo
   * traen y siguen visibles como antes; un `[]` por defecto las escondería al
   * primer guardado.
   */
  @Prop({ type: [Types.ObjectId], default: undefined })
  uploaderSedeIds?: Types.ObjectId[];

  @Prop({ type: [LineDecisionSchema], default: [] })
  lineDecisions!: LineDecision[];

  @Prop({ type: AppliedRefsSchema, default: () => ({}) })
  appliedTo!: AppliedRefs;

  @Prop({ type: [ScanHistoryEntrySchema], default: [] })
  history!: ScanHistoryEntry[];

  /** Último error de extracción, para mostrarlo y poder reintentar. */
  @Prop()
  error?: string;

  @Prop({ required: true })
  createdByEmail!: string;
}

export const InvoiceScanSchema = SchemaFactory.createForClass(InvoiceScan);

// Agrupar páginas y buscar por proveedor exige este índice.
InvoiceScanSchema.index({ supplierDocNumber: 1, invoiceNumber: 1 });

// La misma factura no se puede aplicar dos veces. Índice ÚNICO PARCIAL: solo
// mira las ya aplicadas, así que se pueden tener varios borradores del mismo
// documento mientras se decide, pero solo uno llega al inventario.
InvoiceScanSchema.index(
  { supplierDocNumber: 1, invoiceNumber: 1 },
  {
    unique: true,
    name: 'uniq_applied_invoice',
    partialFilterExpression: {
      status: 'applied',
      supplierDocNumber: { $type: 'string' },
      invoiceNumber: { $type: 'string' },
    },
  },
);

// La lista del módulo ordena por fecha de creación.
InvoiceScanSchema.index({ createdAt: -1 });
