import { sql } from 'drizzle-orm';
import { boolean, index, text, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  app,
  businessId,
  dinero,
  fecha,
  idPk,
  marcasDeTiempo,
  noVacio,
  politicaEmpresa,
  ref,
} from '../../../../shared/db/base';
import type { CajaMovementType, CajaStatus } from '../../domain/caja.constants';

/**
 * Turnos de caja (`caja_sessions` en Mongo). Solo puede haber uno `open` por
 * sede: índice único parcial, con `business_id` primero.
 */
export const cajaSessions = app
  .table(
    'caja_sessions',
    {
      id: idPk(),
      businessId: businessId(),
      sedeId: ref('sede_id').notNull(),
      status: text('status').$type<CajaStatus>().notNull().default('open'),
      openingAmount: dinero('opening_amount').notNull(),
      openingBills: dinero('opening_bills'),
      openingCoins: dinero('opening_coins'),
      openedById: text('opened_by_id').notNull(),
      openedByEmail: text('opened_by_email').notNull(),
      openedByName: text('opened_by_name'),
      openedAt: fecha('opened_at').notNull(),
      note: text('note'),
      /** Constancias del modo sin conexión; null = el turno no las tiene. */
      offlineNotes: text('offline_notes').array(),
      closedAt: fecha('closed_at'),
      closedById: text('closed_by_id'),
      closedByEmail: text('closed_by_email'),
      closedByName: text('closed_by_name'),
      countedAmount: dinero('counted_amount'),
      countedBills: dinero('counted_bills'),
      countedCoins: dinero('counted_coins'),
      expectedCash: dinero('expected_cash'),
      difference: dinero('difference'),
      toleranceApplied: dinero('tolerance_applied'),
      withinTolerance: boolean('within_tolerance'),
      salesCount: dinero('sales_count'),
      salesTotal: dinero('sales_total'),
      cashSalesTotal: dinero('cash_sales_total'),
      movementsIn: dinero('movements_in'),
      movementsOut: dinero('movements_out'),
      closeNote: text('close_note'),
      ...marcasDeTiempo(),
    },
    (t) => [
      // Garantiza una sola caja abierta por sede.
      uniqueIndex('caja_sessions_una_abierta_por_sede')
        .on(t.businessId, t.sedeId)
        .where(sql`${t.status} = 'open'`),
      index('caja_sessions_business_sede_opened_idx').on(t.businessId, t.sedeId, sql`${t.openedAt} desc`),
      index('caja_sessions_business_status_closed_idx').on(t.businessId, t.status, t.closedAt),
      noVacio('caja_sessions', t.openedById),
      noVacio('caja_sessions', t.openedByEmail),
      politicaEmpresa('caja_sessions'),
    ],
  )
  .enableRLS();

/** Movimientos manuales de efectivo de un turno (`caja_movements` en Mongo). */
export const cajaMovements = app
  .table(
    'caja_movements',
    {
      id: idPk(),
      businessId: businessId(),
      sessionId: ref('session_id').notNull(),
      sedeId: ref('sede_id').notNull(),
      type: text('type').$type<CajaMovementType>().notNull(),
      /** Siempre positivo; el tipo define el signo. */
      amount: dinero('amount').notNull(),
      reason: text('reason'),
      note: text('note'),
      userId: text('user_id').notNull(),
      userEmail: text('user_email').notNull(),
      userName: text('user_name'),
      ...marcasDeTiempo(),
    },
    (t) => [
      index('caja_movements_business_session_created_idx').on(t.businessId, t.sessionId, sql`${t.createdAt} desc`),
      noVacio('caja_movements', t.userId),
      noVacio('caja_movements', t.userEmail),
      politicaEmpresa('caja_movements'),
    ],
  )
  .enableRLS();
