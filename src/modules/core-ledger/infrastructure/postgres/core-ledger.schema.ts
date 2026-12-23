import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgPolicy, text, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  app,
  businessId,
  deLaEmpresaActual,
  dinero,
  fecha,
  idPk,
  marcasDeTiempo,
  noVacio,
  ref,
  politicaEmpresa,
} from '../../../../shared/db/base';
import type { AccountType } from '../../domain/ledger.constants';
import type { OperacionConciliacion } from '../../domain/conciliacion';

/**
 * Plan de cuentas (`ledger_accounts` en Mongo). El código es único por empresa.
 */
export const ledgerAccounts = app
  .table(
    'ledger_accounts',
    {
      id: idPk(),
      businessId: businessId(),
      code: text('code').notNull(),
      name: text('name').notNull(),
      type: text('type').$type<AccountType>().notNull(),
      system: boolean('system').notNull().default(false),
      active: boolean('active').notNull().default(true),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('ledger_accounts_business_code_uq').on(t.businessId, t.code),
      index('ledger_accounts_business_type_code_idx').on(t.businessId, t.type, t.code),
      politicaEmpresa('ledger_accounts'),
    ],
  )
  .enableRLS();

/**
 * Libro diario: cabecera del asiento (`ledger_journal_entries` en Mongo).
 *
 * INMUTABLE, y aquí la base lo hace cumplir (como `core_audit_logs`): no hay
 * política de `delete`, y la de `update` solo deja tocar una fila MIENTRAS
 * `reversed_by` sea null. Es el único update legítimo del libro: al reversar,
 * el original queda marcado con el id de su contra-asiento (`reversedBy`). Una
 * vez marcado, ninguna política lo muestra a `update`: ya no se puede tocar más.
 *
 * RLS no limita columnas: que ese update solo escriba `reversed_by` lo
 * garantiza el repositorio (único lugar que escribe esta tabla). Si quien
 * integra la migración quiere el cinturón extra, un trigger `before update`
 * que rechace cambios en cualquier otra columna cierra la brecha.
 *
 * Índices únicos (checklist 1.13), con `business_id` primero:
 *  - `number`: consecutivo AS-n;
 *  - origen vivo: un asiento original sin reversar por (sourceType, sourceId);
 *  - una sola reversa por asiento.
 */
export const ledgerJournalEntries = app
  .table(
    'ledger_journal_entries',
    {
      id: idPk(),
      businessId: businessId(),
      number: text('number').notNull(),
      /** YYYY-MM-DD (cadena, como en Mongo). */
      date: text('date').notNull(),
      sourceType: text('source_type').notNull(),
      sourceId: text('source_id'),
      memo: text('memo'),
      totalDebit: dinero('total_debit').notNull(),
      totalCredit: dinero('total_credit').notNull(),
      /** Si es un contra-asiento, el id del asiento que reversa. */
      reversalOf: ref('reversal_of'),
      /** Si ya fue reversado, el id del contra-asiento (único puntero mutable). */
      reversedBy: ref('reversed_by'),
      createdByEmail: text('created_by_email'),
      ...marcasDeTiempo(),
    },
    (t) => [
      uniqueIndex('ledger_journal_entries_business_number_uq').on(t.businessId, t.number),
      uniqueIndex('ledger_journal_entries_origen_vivo_unico')
        .on(t.businessId, t.sourceType, t.sourceId)
        .where(sql`${t.sourceId} is not null and ${t.reversalOf} is null and ${t.reversedBy} is null`),
      uniqueIndex('ledger_journal_entries_una_reversa_por_asiento')
        .on(t.businessId, t.reversalOf)
        .where(sql`${t.reversalOf} is not null`),
      index('ledger_journal_entries_business_date_idx').on(t.businessId, sql`${t.date} desc`),
      index('ledger_journal_entries_business_origen_idx').on(t.businessId, t.sourceType, t.sourceId, t.reversalOf),
      // Cuadre y no negativos también en la base (los `min: 0` de Mongoose más
      // débitos = créditos, que hoy valida `LedgerService`). Un asiento viejo
      // descuadrado hará fallar la copia de la fase 4: es lo que se quiere.
      noVacio('ledger_journal_entries', t.number),
      noVacio('ledger_journal_entries', t.date),
      noVacio('ledger_journal_entries', t.sourceType),
      check('ledger_je_totales_ok', sql`${t.totalDebit} >= 0 and ${t.totalCredit} >= 0 and ${t.totalDebit} = ${t.totalCredit}`),
      pgPolicy('ledger_journal_entries_lectura', { as: 'permissive', for: 'select', using: deLaEmpresaActual }),
      pgPolicy('ledger_journal_entries_insercion', { as: 'permissive', for: 'insert', withCheck: deLaEmpresaActual }),
      pgPolicy('ledger_journal_entries_marcar_reversado', {
        as: 'permissive',
        for: 'update',
        using: sql`business_id = (select app.current_business_id()) and reversed_by is null`,
        withCheck: deLaEmpresaActual,
      }),
    ],
  )
  .enableRLS();

/**
 * Renglones del asiento (`lines` embebido en Mongo). De SOLO AGREGAR: select e
 * insert, sin update ni delete. Lleva su propio `business_id` (RLS no sigue
 * llaves foráneas).
 */
export const ledgerJournalLines = app
  .table(
    'ledger_journal_lines',
    {
      id: idPk(),
      businessId: businessId(),
      entryId: ref('entry_id').notNull(),
      /** Posición dentro del asiento (0, 1, …): conserva el orden del arreglo. */
      position: integer('position').notNull(),
      accountCode: text('account_code').notNull(),
      accountName: text('account_name').notNull(),
      debit: dinero('debit').notNull().default(0),
      credit: dinero('credit').notNull().default(0),
      sedeId: ref('sede_id'),
      memo: text('memo'),
    },
    (t) => [
      uniqueIndex('ledger_journal_lines_entry_position_uq').on(t.businessId, t.entryId, t.position),
      index('ledger_journal_lines_business_account_idx').on(t.businessId, t.accountCode),
      noVacio('ledger_journal_lines', t.accountCode),
      noVacio('ledger_journal_lines', t.accountName),
      check('ledger_jl_montos_no_neg', sql`${t.debit} >= 0 and ${t.credit} >= 0`),
      pgPolicy('ledger_journal_lines_lectura', { as: 'permissive', for: 'select', using: deLaEmpresaActual }),
      pgPolicy('ledger_journal_lines_insercion', { as: 'permissive', for: 'insert', withCheck: deLaEmpresaActual }),
    ],
  )
  .enableRLS();

/**
 * Contador atómico del consecutivo de asientos (una fila por empresa y clave,
 * como `counters` de Mongo con la clave `ledger:asiento`). Propio del libro:
 * ventas tendrá el suyo.
 */
export const ledgerCounters = app
  .table(
    'ledger_counters',
    {
      id: idPk(),
      businessId: businessId(),
      clave: text('clave').notNull(),
      seq: integer('seq').notNull().default(0),
    },
    (t) => [uniqueIndex('ledger_counters_business_clave_uq').on(t.businessId, t.clave), politicaEmpresa('ledger_counters')],
  )
  .enableRLS();

/** Asientos que el posteo automático no pudo escribir o reversar (`ledger_conciliacion_pendientes`). */
export const ledgerConciliacionPendientes = app
  .table(
    'ledger_conciliacion_pendientes',
    {
      id: idPk(),
      businessId: businessId(),
      sourceType: text('source_type').notNull(),
      sourceId: text('source_id').notNull(),
      operacion: text('operacion').$type<OperacionConciliacion>().notNull(),
      error: text('error').notNull(),
      intentos: integer('intentos').notNull(),
      ultimoFallo: fecha('ultimo_fallo').notNull(),
      resuelto: boolean('resuelto').notNull().default(false),
      resueltoEn: fecha('resuelto_en'),
      ...marcasDeTiempo(),
    },
    (t) => [
      // Un solo pendiente abierto por (origen, operación).
      uniqueIndex('ledger_pendientes_abierto_unico')
        .on(t.businessId, t.sourceType, t.sourceId, t.operacion)
        .where(sql`${t.resuelto} = false`),
      index('ledger_pendientes_business_resuelto_fallo_idx').on(t.businessId, t.resuelto, sql`${t.ultimoFallo} desc`),
      politicaEmpresa('ledger_conciliacion_pendientes'),
    ],
  )
  .enableRLS();
