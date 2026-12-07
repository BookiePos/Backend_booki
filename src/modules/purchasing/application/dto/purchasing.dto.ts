import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  PAYMENT_METHODS,
  type FinancePaymentMethod,
} from '../../../finance/domain/finance.constants';
import { MAX_PURCHASE_FACTOR } from '../../../inventory/domain/purchase-unit';

export class PurchaseLineDto {
  @IsOptional()
  @IsMongoId()
  productId?: string;

  @IsString()
  description!: string;

  @IsInt()
  @Min(1)
  qty!: number;

  @IsInt()
  @Min(0)
  unitCost!: number;

  /**
   * `qty` y `unitCost` van en la PRESENTACIÓN de compra del producto: 3 bultos
   * a $95.000 el bulto, que es como llega la factura del proveedor.
   *
   * Exige que el producto tenga presentación definida; si no, se rechaza en vez
   * de asumir factor 1, porque "3 bultos" entrando como 3 gramos dejaría el
   * inventario en nada.
   */
  @IsOptional()
  @IsBoolean()
  inPurchaseUnits?: boolean;

  /**
   * Cuánto trae UNA presentación de este renglón, en la unidad de consumo,
   * cuando no es la de la ficha: la bolsa de 2,5 kg de un proveedor frente al
   * bulto de 25 kg de la ficha. Con él, el producto no necesita presentación.
   */
  @IsOptional()
  @IsPositive()
  @Max(MAX_PURCHASE_FACTOR)
  purchaseFactor?: number;

  @IsOptional()
  @IsString()
  taxCode?: string;
}

export class CreatePurchaseOrderDto {
  @IsMongoId()
  sedeId!: string;

  @IsOptional()
  @IsMongoId()
  supplierId?: string;

  @IsString()
  supplierName!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'issueDate debe ser YYYY-MM-DD' })
  issueDate!: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'expectedDate debe ser YYYY-MM-DD',
  })
  expectedDate?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseLineDto)
  lines!: PurchaseLineDto[];

  @IsOptional()
  @IsString()
  note?: string;

  /** Si es true, la orden se crea directamente como 'sent'. */
  @IsOptional()
  @IsBoolean()
  send?: boolean;
}

export class UpdatePurchaseOrderDto {
  @IsOptional()
  @IsMongoId()
  supplierId?: string;

  @IsOptional()
  @IsString()
  supplierName?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'expectedDate debe ser YYYY-MM-DD',
  })
  expectedDate?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseLineDto)
  lines?: PurchaseLineDto[];

  @IsOptional()
  @IsString()
  note?: string;
}

export class ReceiveLineDto {
  @IsInt()
  @Min(0)
  lineIndex!: number;

  @IsInt()
  @Min(1)
  qty!: number;

  @IsOptional()
  @IsString()
  lotCode?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'expiresAt debe ser YYYY-MM-DD' })
  expiresAt?: string;
}

export class ReceivePurchaseOrderDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date debe ser YYYY-MM-DD' })
  date!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReceiveLineDto)
  lines!: ReceiveLineDto[];

  @IsOptional()
  @IsString()
  note?: string;

  /** Genera una CxP por el valor recibido en esta recepción. */
  @IsOptional()
  @IsBoolean()
  generatePayable?: boolean;

  /**
   * Con qué se pagó una compra de contado (sin CxP): efectivo sale de Caja;
   * transferencia o tarjeta, de Bancos. Sin él se asume efectivo.
   */
  @IsOptional()
  @IsIn(PAYMENT_METHODS)
  paymentMethod?: FinancePaymentMethod;

  /** Vencimiento de la CxP (si se genera). Por defecto, 30 días. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dueDate debe ser YYYY-MM-DD' })
  dueDate?: string;

  @IsOptional()
  @IsString()
  docNumber?: string;
}
