import { coreAuditLogs } from '../../../modules/core-audit/infrastructure/postgres/core-audit.schema';
import { coreParameters } from '../../../modules/core-params/infrastructure/postgres/core-params.schema';
import { coreTaxRates } from '../../../modules/core-tax/infrastructure/postgres/core-tax.schema';
import { directo } from '../definir';
import type { Copiador } from '../tipos';

/** core-params (parámetros versionados), core-tax (tarifas) y core-audit (bitácora). */
export const copiadoresParametros: Copiador[] = [
  // `value` es `Mixed`: los textos siguen siendo texto y los números, números (la columna lo guarda como JSON).
  directo({ nombre: 'core_parameters', alcance: 'empresa', coleccion: 'core_parameters', tabla: coreParameters }),
  directo({ nombre: 'core_tax_rates', alcance: 'empresa', coleccion: 'core_tax_rates', tabla: coreTaxRates, sumas: ['rate'] }),
  directo({ nombre: 'core_audit_logs', alcance: 'empresa', coleccion: 'core_audit_logs', tabla: coreAuditLogs, sumas: ['durationMs'] }),
];
