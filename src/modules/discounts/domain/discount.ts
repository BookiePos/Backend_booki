import type { DiscountKind } from './discount.constants';

/** Descuento predefinido de una sede, en plano (sin Mongoose). Referencias como cadena. */
export interface DescuentoData {
  id: string;
  /** Alias legado de `id` que lee el contrato HTTP. */
  _id: string;
  sedeId: string;
  name: string;
  type: DiscountKind;
  value: number;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export type NuevoDescuento = Pick<DescuentoData, 'sedeId' | 'name' | 'type' | 'value' | 'active'>;

/** Campos editables; `undefined` = no tocar. */
export type CambiosDescuento = Partial<Pick<DescuentoData, 'name' | 'type' | 'value' | 'active'>>;
