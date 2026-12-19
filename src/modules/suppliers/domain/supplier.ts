import type { SupplierDocType } from './supplier.constants';

/** Proveedor (compras de mercancía e insumos), en plano (sin Mongoose). */
export interface ProveedorData {
  id: string;
  /** Alias legado de `id` que lee el contrato HTTP. */
  _id: string;
  name: string;
  docType: SupplierDocType;
  docNumber: string;
  phone?: string;
  email?: string;
  contactName?: string;
  address?: string;
  city?: string;
  category?: string;
  notes?: string;
  active: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export type NuevoProveedor = Pick<ProveedorData, 'name' | 'docNumber'> &
  Partial<Omit<ProveedorData, 'id' | '_id' | 'name' | 'docNumber' | 'createdAt' | 'updatedAt'>>;

/**
 * Campos editables; `undefined` = no tocar, `null` = quitar el campo
 * (solo los opcionales).
 */
export interface CambiosProveedor {
  name?: string;
  docType?: SupplierDocType;
  docNumber?: string;
  phone?: string | null;
  email?: string | null;
  contactName?: string | null;
  address?: string | null;
  city?: string | null;
  category?: string | null;
  notes?: string | null;
  active?: boolean;
}

/** El tipo y número de documento ya pertenecen a otro proveedor. */
export class ProveedorDuplicadoError extends Error {
  constructor() {
    super('Ya existe un proveedor con ese documento');
    this.name = 'ProveedorDuplicadoError';
  }
}
