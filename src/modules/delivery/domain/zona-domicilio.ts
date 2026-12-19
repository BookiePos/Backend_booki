/** Zona de domicilio con tarifa fija, por sede, en plano (sin Mongoose). */
export interface ZonaDomicilioData {
  id: string;
  /** Alias legado de `id` que lee el contrato HTTP. */
  _id: string;
  sedeId: string;
  name: string;
  /** COP entero. */
  fee: number;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export type NuevaZonaDomicilio = Pick<ZonaDomicilioData, 'sedeId' | 'name' | 'fee' | 'active'>;

/** Campos editables; `undefined` = no tocar. */
export type CambiosZonaDomicilio = Partial<Pick<ZonaDomicilioData, 'name' | 'fee' | 'active'>>;
