import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsPositive,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_PURCHASE_FACTOR } from '../../../inventory/domain/purchase-unit';
import { LINE_TARGETS, LineTarget } from '../../domain/invoice-scan.constants';
import {
  ITEM_TYPES,
  ItemType,
} from '../../../inventory/domain/inventory.constants';
import {
  PAYMENT_METHODS,
  type FinancePaymentMethod,
} from '../../../finance/domain/finance.constants';

/**
 * Opciones al aplicar la factura. Todo opcional: el cuerpo vacío sigue valiendo.
 *
 * `paymentMethod`: con qué se pagó una factura de contado. Efectivo sale de
 * Caja; transferencia o tarjeta, de Bancos (la recepción y los gastos). Sin él,
 * la mercancía se asume pagada en efectivo, como antes.
 */
export class ApplyInvoiceScanDto {
  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  paymentMethod?: FinancePaymentMethod;
}

/** Cómo se emparejó un renglón; mismos valores que `LineDecision.matchedBy`. */
export const MATCHED_BY = [
  'alias',
  'barcode',
  'sku',
  'name',
  'manual',
  'none',
] as const;
export type MatchedBy = (typeof MATCHED_BY)[number];

/** Datos con los que crear un producto que no existe en el inventario. */
export class NewProductDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  sku?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  unit?: string;

  @IsOptional()
  @IsMongoId()
  categoryId?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  cost?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  salePrice?: number;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  barcode?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  minStock?: number;

  /** Producto o Montaje: obligatorio para crear el producto al aplicar. */
  @IsOptional()
  @IsIn(ITEM_TYPES as readonly string[])
  itemType?: ItemType;

  /**
   * Presentación con la que el proveedor despacha: "bulto", "caja", "bolsa".
   *
   * Se captura en la misma revisión porque la factura es justo el momento en
   * que se sabe —el papel dice "3 BULTOS HARINA"—. Sin ella, el producto nacía
   * sin presentación y el renglón no podía marcarse como "viene en bultos":
   * había que traducir la cantidad a mano antes de aplicar.
   */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  purchaseUnit?: string;

  /** Cuántas unidades de consumo trae esa presentación (25000 g el bulto). */
  @IsOptional()
  @IsNumber()
  @Min(0)
  purchaseFactor?: number;

  /** No se vende en el POS: no hace falta precio de venta. */
  @IsOptional()
  @IsBoolean()
  notSold?: boolean;

  /** La persona confirmó contra la factura los datos prellenados. */
  @IsOptional()
  @IsBoolean()
  reviewed?: boolean;
}

/** Qué hacer con un renglón al aplicar la factura. */
export class LineDecisionDto {
  @IsInt()
  @Min(0)
  lineIndex!: number;

  @IsIn(LINE_TARGETS as readonly string[])
  target!: LineTarget;

  @IsOptional()
  @IsMongoId()
  productId?: string;

  @IsOptional()
  @IsBoolean()
  createProduct?: boolean;

  @IsOptional()
  @IsMongoId()
  categoryId?: string;

  /**
   * La cantidad de la factura viene en la presentación de compra del producto
   * ("3 BULTOS"), no en la unidad de consumo. Se propone solo cuando el
   * producto emparejado tiene presentación definida, y la persona lo confirma.
   */
  @IsOptional()
  @IsBoolean()
  inPurchaseUnits?: boolean;

  /** Contenido de una unidad del renglón, en la unidad de consumo. */
  @IsOptional()
  @IsPositive()
  @Max(MAX_PURCHASE_FACTOR)
  contenido?: number;

  /**
   * Lo devuelve el propio API y la pantalla lo reenvía tal cual. Se acepta
   * para no rechazar la petición, pero se ignora: el servicio lo recalcula.
   */
  @IsOptional()
  @IsString()
  contenidoFuente?: string;

  /** Vencimiento del lote, para insumos perecederos. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'La fecha de vencimiento debe ser AAAA-MM-DD',
  })
  expiresAt?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => NewProductDto)
  newProduct?: NewProductDto;

  /**
   * Cómo se emparejó la línea. La API lo devuelve en cada decisión y la
   * pantalla de revisión reenvía las decisiones tal cual al guardar: sin
   * declararlo aquí, `forbidNonWhitelisted` rechazaba con 400 el guardado —y
   * con él el botón "Aplicar", que guarda antes de aplicar—.
   */
  @IsOptional()
  @IsIn(MATCHED_BY as readonly string[])
  matchedBy?: MatchedBy;
}

export class UpdateInvoiceScanDto {
  /**
   * Borrador completo corregido por la persona.
   *
   * Va como objeto libre y no como DTO anidado a propósito: lo que el modelo
   * leyó puede traer campos parciales o inesperados, y el parser defensivo del
   * dominio ya sabe normalizarlo. Validarlo aquí campo a campo solo lograría
   * rechazar correcciones legítimas a medio escribir.
   */
  @IsOptional()
  @IsObject()
  draft?: Record<string, unknown>;

  /** Proveedor elegido a mano (o vacío para quitar el emparejamiento). */
  @IsOptional()
  supplierId?: string | null;

  /** Sede a la que entra la mercancía. */
  @IsOptional()
  sedeId?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LineDecisionDto)
  lineDecisions?: LineDecisionDto[];
}

export class MergeInvoiceScanDto {
  /** Factura que se absorbe como página adicional de esta. */
  @IsMongoId()
  sourceId!: string;
}

/** Nombre del proveedor escrito a mano (sin esperar a la primera factura). */
export class CreateSupplierAliasDto {
  @IsMongoId()
  supplierId!: string;

  @IsString()
  @MaxLength(200)
  texto!: string;

  @IsMongoId()
  productId!: string;

  @IsOptional()
  @IsPositive()
  @Max(MAX_PURCHASE_FACTOR)
  contenido?: number;
}

export class UpdateSupplierAliasDto {
  @IsOptional()
  @IsMongoId()
  productId?: string;

  /** null borra el contenido: la factura viene en la unidad de consumo. */
  @IsOptional()
  @IsPositive()
  @Max(MAX_PURCHASE_FACTOR)
  contenido?: number | null;
}

export class SplitInvoiceScanDto {
  @IsInt()
  @Min(0)
  pageIndex!: number;
}
