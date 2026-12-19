import type { InvoiceScanStatus, LineTarget, ScanAction } from './invoice-scan.constants';

/**
 * Tipos planos de la factura escaneada (sin Mongoose ni ObjectId). Los
 * repositorios entregan y reciben esto, con toda referencia como cadena; qué
 * base lo guarda es asunto de la infraestructura.
 */

/** Una foto de la factura. Una factura de dos hojas tiene dos páginas. */
export interface PaginaData {
  /** URL pública: solo las facturas anteriores al bucket privado la tienen. */
  imageUrl?: string;
  imagePathname: string;
  privada?: boolean;
  /** Capa de texto del PDF, cuando la traía. */
  text?: string;
  /** Respuesta cruda del modelo, tal cual llegó. */
  raw?: unknown;
  model?: string;
  extractedAt?: Date;
}

/** Ficha del producto que la factura trae y el inventario no tiene. */
export interface BorradorProductoNuevoData {
  sku?: string;
  name?: string;
  unit?: string;
  categoryId?: string;
  cost?: number;
  salePrice?: number;
  barcode?: string;
  minStock?: number;
  itemType?: 'ingredient' | 'product' | 'assembly';
  purchaseUnit?: string;
  purchaseFactor?: number;
  notSold?: boolean;
  reviewed?: boolean;
}

/** Qué hacer con un renglón de la factura al aplicarla. */
export interface DecisionLineaData {
  lineIndex: number;
  target: LineTarget;
  productId?: string;
  createProduct: boolean;
  categoryId?: string;
  newProduct?: BorradorProductoNuevoData;
  inPurchaseUnits: boolean;
  contenido?: number;
  contenidoFuente?: string;
  expiresAt?: string;
  matchedBy?: string;
}

/** Entrada del historial de la factura. */
export interface HistorialData {
  at: Date;
  userEmail?: string;
  action: ScanAction;
  detail?: string;
}

/** Lo que se creó al aplicar: un reintento salta lo que ya está aquí. */
export interface AplicadoData {
  supplierId?: string;
  purchaseOrderId?: string;
  expenseIds: string[];
  createdProductIds: string[];
  payableId?: string;
}

/** Una factura de compra escaneada: un documento = una factura (varias páginas). */
export interface FacturaEscaneadaData {
  id: string;
  /** Alias legado de `id`: la respuesta HTTP sigue leyendo `_id`. */
  _id: string;
  pages: PaginaData[];
  status: InvoiceScanStatus;
  extractions?: number;
  /** Borrador normalizado (`ExtractedInvoice`), editable. */
  draft?: unknown;
  supplierDocNumber?: string;
  invoiceNumber?: string;
  supplierId?: string;
  supplierMatch: string;
  sedeId?: string;
  uploaderSedeIds?: string[];
  lineDecisions: DecisionLineaData[];
  appliedTo: AplicadoData;
  history: HistorialData[];
  error?: string;
  createdByEmail: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/** Datos para crear una factura: sin lo que pone la base. */
export type NuevaFacturaEscaneada = Partial<
  Omit<FacturaEscaneadaData, 'id' | '_id' | 'createdAt' | 'updatedAt'>
> &
  Pick<FacturaEscaneadaData, 'pages' | 'status' | 'createdByEmail' | 'history'>;

/**
 * Lo que se reescribe de una factura existente. Una llave ausente no se toca;
 * con valor `undefined` el campo se quita. `extractions` NO va aquí: lo cambian
 * las operaciones atómicas del repositorio (un guardado completo pisaría el
 * incremento de una lectura concurrente).
 */
export type CambiosFactura = Partial<
  Pick<
    FacturaEscaneadaData,
    | 'pages'
    | 'status'
    | 'draft'
    | 'supplierDocNumber'
    | 'invoiceNumber'
    | 'supplierId'
    | 'supplierMatch'
    | 'sedeId'
    | 'lineDecisions'
    | 'appliedTo'
    | 'error'
  >
>;

/** Un nombre que el proveedor da a un producto (aprendido o cargado a mano). */
export interface AliasProveedorData {
  id: string;
  _id: string;
  supplierId: string;
  /** Texto normalizado: la clave del cruce. */
  rawText: string;
  productId: string;
  textoOriginal?: string;
  contenido?: number;
  hits: number;
  lastUsedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface NuevoAliasProveedor {
  supplierId: string;
  rawText: string;
  textoOriginal: string;
  productId: string;
  contenido?: number;
}
