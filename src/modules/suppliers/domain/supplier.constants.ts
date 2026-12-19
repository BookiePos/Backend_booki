export const SUPPLIER_DOC_TYPES = ['NIT', 'CC', 'CE'] as const;
export type SupplierDocType = (typeof SUPPLIER_DOC_TYPES)[number];
