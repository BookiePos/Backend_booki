import type { CustomerDocType } from './customer.constants';

/** Cliente registrado (directorio de facturación y cuentas por cobrar), en plano (sin Mongoose). */
export interface ClienteData {
  id: string;
  /** Alias legado de `id` que lee el contrato HTTP. */
  _id: string;
  name: string;
  docType: CustomerDocType;
  docNumber: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  dianDocType?: string;
  nitDv?: string;
  tipoPersona?: string;
  responsabilidadesFiscales?: string[];
  regimen?: string;
  municipioDane?: string;
  emailFacturacion?: string;
  creditLimit: number;
  /** Lista de precios con la que se le cobra; sin ella, precio de mostrador. */
  priceListId?: string;
  notes?: string;
  active: boolean;
  createdByEmail?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export type NuevoCliente = Pick<ClienteData, 'name' | 'docType' | 'docNumber' | 'creditLimit' | 'active'> &
  Partial<Omit<ClienteData, 'id' | '_id' | 'createdAt' | 'updatedAt'>>;

/**
 * Campos editables; `undefined` = no tocar, `null` = quitar el campo
 * (solo los opcionales).
 */
export interface CambiosCliente {
  name?: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  creditLimit?: number;
  priceListId?: string | null;
  dianDocType?: string | null;
  nitDv?: string | null;
  tipoPersona?: string | null;
  responsabilidadesFiscales?: string[];
  regimen?: string | null;
  municipioDane?: string | null;
  emailFacturacion?: string | null;
  notes?: string | null;
  active?: boolean;
}

/** El tipo y número de documento ya pertenecen a otro cliente. */
export class ClienteDuplicadoError extends Error {
  constructor() {
    super('Ya existe un cliente con ese documento');
    this.name = 'ClienteDuplicadoError';
  }
}
