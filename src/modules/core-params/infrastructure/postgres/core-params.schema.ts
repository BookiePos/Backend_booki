import { sql } from 'drizzle-orm';
import { boolean, customType, index, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { app, businessId, idPk, marcasDeTiempo, noVacio, politicaEmpresa, ref } from '../../../../shared/db/base';
import type { ParamGroup, ParamValueType } from '../../domain/params.constants';
import type { ParamValue } from '../../domain/parameter';

/**
 * Valor de la vigencia (número, texto o booleano) como JSON en una columna
 * `text`. No es `jsonb` a propósito: el texto numérico ("123") sería releído
 * como número según el driver (Drizzle vuelve a parsear lo que el driver ya
 * entregó parseado), y aquí el tipo del valor importa.
 */
const valorParametro = customType<{ data: ParamValue; driverData: string }>({
  dataType: () => 'text',
  toDriver: (v) => JSON.stringify(v),
  fromDriver: (v) => JSON.parse(v) as ParamValue,
});

/**
 * Versiones (vigencias) de los parámetros de la empresa (`core_parameters` en
 * Mongo). El histórico es inmutable: solo se agregan filas.
 */
export const coreParameters = app
  .table(
    'core_parameters',
    {
      id: idPk(),
      businessId: businessId(),
      key: text('key').notNull(),
      label: text('label').notNull(),
      group: text('group_name').$type<ParamGroup>().notNull(),
      valueType: text('value_type').$type<ParamValueType>().notNull(),
      /** número, texto o booleano según `valueType`. */
      value: valorParametro('value').notNull(),
      /** `null` = global de la empresa; con id = excepción de esa sede. */
      sedeId: ref('sede_id'),
      unit: text('unit'),
      /** Inicio de vigencia (YYYY-MM-DD). */
      effectiveFrom: text('effective_from').notNull(),
      note: text('note'),
      system: boolean('system').notNull().default(false),
      createdByEmail: text('created_by_email'),
      ...marcasDeTiempo(),
    },
    (t) => [
      // Una sola versión por clave, alcance y fecha. En Mongo `null` cuenta como un
      // valor más del índice único; en Postgres los NULL son distintos, así que el
      // alcance global se lleva a '' (los ids de sede nunca son vacíos).
      uniqueIndex('core_parameters_business_key_sede_vigencia_uq').on(
        t.businessId,
        t.key,
        sql`coalesce(${t.sedeId}, '')`,
        t.effectiveFrom,
      ),
      index('core_parameters_business_id_idx').on(t.businessId),
      index('core_parameters_business_group_idx').on(t.businessId, t.group),
      noVacio('core_parameters', t.key),
      noVacio('core_parameters', t.label),
      noVacio('core_parameters', t.effectiveFrom),
      politicaEmpresa('core_parameters'),
    ],
  )
  .enableRLS();
