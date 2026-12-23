import { boolean, index, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { app, businessId, dinero, idPk, marcasDeTiempo, noVacio, politicaEmpresa } from '../../../../shared/db/base';
import type { TaxBasis, TaxKind } from '../../domain/tax.constants';

/**
 * Vigencias de impuestos de la empresa (`core_tax_rates` en Mongo). Cambiar una
 * tarifa abre una vigencia nueva y conserva el histórico.
 */
export const coreTaxRates = app
  .table(
    'core_tax_rates',
    {
      id: idPk(),
      businessId: businessId(),
      /** Código estable en mayúsculas (IVA_19, INC_8). */
      code: text('code').notNull(),
      name: text('name').notNull(),
      kind: text('kind').$type<TaxKind>().notNull(),
      /** Porcentaje (19 = 19 %) o pesos por unidad si `basis` es `por_unidad`. */
      rate: dinero('rate').notNull(),
      basis: text('basis').$type<TaxBasis>().default('porcentaje'),
      /** Inicio de vigencia (YYYY-MM-DD). */
      effectiveFrom: text('effective_from').notNull(),
      active: boolean('active').notNull().default(true),
      system: boolean('system').notNull().default(false),
      note: text('note'),
      createdByEmail: text('created_by_email'),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('core_tax_rates_business_code_vigencia_uq').on(t.businessId, t.code, t.effectiveFrom),
      index('core_tax_rates_business_id_idx').on(t.businessId),
      index('core_tax_rates_business_kind_idx').on(t.businessId, t.kind),
      noVacio('core_tax_rates', t.code),
      noVacio('core_tax_rates', t.effectiveFrom),
      politicaEmpresa('core_tax_rates'),
    ],
  )
  .enableRLS();
