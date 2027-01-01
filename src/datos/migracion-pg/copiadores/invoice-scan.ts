import {
  invoiceScans,
  supplierItemAliases,
} from '../../../modules/invoice-scan/infrastructure/postgres/invoice-scan.schema';
import { directo } from '../definir';
import type { Copiador } from '../tipos';

/**
 * Facturas escaneadas y alias de renglones por proveedor. `pages`, `draft`,
 * `lineDecisions`, `appliedTo` e `history` van en `jsonb` tal cual (referencias a
 * cadena hex, fechas a texto ISO que el repositorio revive en `pages[].extractedAt`
 * e `history[].at`); `uploaderSedeIds` a arreglo de textos.
 */
export const copiadoresInvoiceScan: Copiador[] = [
  directo({ nombre: 'invoice_scans', alcance: 'empresa', coleccion: 'invoice_scans', tabla: invoiceScans, sumas: ['extractions'] }),
  directo({ nombre: 'supplier_item_aliases', alcance: 'empresa', coleccion: 'supplier_item_aliases', tabla: supplierItemAliases, sumas: ['hits', 'contenido'] }),
];
