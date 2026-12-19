export const CUSTOMER_DOC_TYPES = ['CC', 'NIT', 'CE', 'PAS'] as const;
export type CustomerDocType = (typeof CUSTOMER_DOC_TYPES)[number];
