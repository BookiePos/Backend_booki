import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { cop, sumBy } from '../../finance/domain/money.util';
import { PERMISSIONS } from '../../core-auth/domain/permissions';
import { ParamsService } from '../../core-params/application/params.service';
import { CajaYaAbiertaError, type MovimientoCaja, type SesionCaja } from '../domain/caja';
import {
  SESION_CAJA_REPOSITORY,
  type SesionCajaRepository,
} from '../domain/repositories/sesion-caja.repository';
import {
  MOVIMIENTO_CAJA_REPOSITORY,
  type MovimientoCajaRepository,
} from '../domain/repositories/movimiento-caja.repository';
import {
  VENTAS_DEL_TURNO_REPOSITORY,
  type VentasDelTurnoRepository,
} from '../domain/repositories/ventas-del-turno.repository';
import { cashAmountOf } from '../../sales/domain/sale-payments';
import { SedesService } from '../../sedes/application/sedes.service';
import type { SedeData } from '../../sedes/domain/sede';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { allowedSedeIds, assertSedeAccess } from '../../core-auth/domain/sede-access';
import { OpenCajaDto } from './dto/open-caja.dto';
import { CloseCajaDto } from './dto/close-caja.dto';
import { CajaMovementDto } from './dto/caja-movement.dto';
import { nombreVisible } from '../domain/nombre-visible';
import { contar } from '../../../shared/texto/contar';

/** Totales calculados de un turno de caja. */
export interface CajaTotals {
  salesCount: number;
  salesTotal: number;
  cashSalesTotal: number;
  movementsIn: number;
  movementsOut: number;
  /** Efectivo que debería haber: base + ventas efectivo + ingresos − salidas. */
  expectedCash: number;
}

/** Resumen del día de la caja de una sede (para el panel del ERP). */
export interface CajaOverviewRow {
  sedeId: string;
  sedeName: string;
  /** 'none' = sin apertura hoy · 'open' = abierta · 'closed' = ya cerró. */
  status: 'none' | 'open' | 'closed';
  sessionId?: string;
  openingAmount?: number;
  openedAt?: Date;
  openedByEmail?: string;
  openedByName?: string;
  closedAt?: Date;
  closedByEmail?: string;
  closedByName?: string;
  countedAmount?: number;
  expectedCash?: number;
  difference?: number;
  salesCount: number;
  salesTotal: number;
  cashSalesTotal: number;
  movementsIn: number;
  movementsOut: number;
}

/** Fila de efectivo en vivo de un turno abierto (tesorería). */
export interface CajaLiveCashRow {
  sedeId: string;
  sedeName: string;
  sessionId: string;
  openingAmount: number;
  openedAt: Date;
  expectedCash: number;
  salesTotal: number;
}

export interface CajaLiveCash {
  rows: CajaLiveCashRow[];
  total: number;
}

/** Fila de un cierre de caja (turno cerrado) para el cuadro de arqueos. */
export interface CajaClosingRow {
  sessionId: string;
  sedeId: string;
  sedeName: string;
  openedAt: Date;
  closedAt?: Date;
  closedByEmail?: string;
  closedByName?: string;
  openingAmount: number;
  salesCount: number;
  salesTotal: number;
  cashSalesTotal: number;
  movementsIn: number;
  movementsOut: number;
  expectedCash: number;
  countedAmount: number;
  difference: number;
  /** Tolerancia aplicada al cierre y si el descuadre quedó dentro de ella. */
  toleranceApplied?: number;
  withinTolerance?: boolean;
}

export interface CajaClosingsReport {
  from: string;
  to: string;
  rows: CajaClosingRow[];
  totals: {
    count: number;
    openingTotal: number;
    salesTotal: number;
    expectedCash: number;
    countedAmount: number;
    difference: number;
  };
}

export interface CajaOverview {
  date: string;
  rows: CajaOverviewRow[];
  totals: {
    sedes: number;
    openCount: number;
    closedCount: number;
    noneCount: number;
    openingTotal: number;
    salesCount: number;
    salesTotal: number;
    cashSalesTotal: number;
    expectedCashTotal: number;
  };
}

@Injectable()
export class CajaService {
  constructor(
    @Inject(SESION_CAJA_REPOSITORY)
    private readonly sessions: SesionCajaRepository,
    @Inject(MOVIMIENTO_CAJA_REPOSITORY)
    private readonly movements: MovimientoCajaRepository,
    @Inject(VENTAS_DEL_TURNO_REPOSITORY)
    private readonly ventas: VentasDelTurnoRepository,
    private readonly sedes: SedesService,
    private readonly params: ParamsService,
  ) {}

  /**
   * Resumen del día de todas las cajas (sedes) que el usuario puede ver:
   * con cuánto abrieron, si ya cerraron y con cuánto, y las ventas del turno.
   */
  async overview(user: JwtUser, date?: string): Promise<CajaOverview> {
    const todayStr = new Date().toLocaleDateString('en-CA');
    const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '')
      ? (date as string)
      : todayStr;
    const start = new Date(`${dateStr}T00:00:00`);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const isToday = dateStr === todayStr;

    // Sedes visibles para el usuario (según su alcance): activas, por nombre.
    const allowed = allowedSedeIds(user);
    const sedes = (await this.sedes.list(allowed))
      .filter((s) => s.active === true)
      .sort(porNombre);
    const sedeIds = sedes.map((s) => s.id);

    // Sesiones del día (abiertas hoy) + cualquiera abierta ahora (turno nocturno).
    const sessions = await this.sessions.listarDelDia(sedeIds, { desde: start, hasta: end }, isToday);

    // Sesión representativa por sede: la abierta; si no, la más reciente del día.
    const bySede = new Map<string, SesionCaja>();
    for (const s of sessions) {
      const key = s.sedeId;
      const prev = bySede.get(key);
      if (!prev) {
        bySede.set(key, s);
      } else if (prev.status !== 'open' && s.status === 'open') {
        bySede.set(key, s);
      }
    }

    const rows: CajaOverviewRow[] = [];
    for (const sede of sedes) {
      const session = bySede.get(sede.id);
      if (!session) {
        rows.push({
          sedeId: sede.id,
          sedeName: sede.name,
          status: 'none',
          salesCount: 0,
          salesTotal: 0,
          cashSalesTotal: 0,
          movementsIn: 0,
          movementsOut: 0,
        });
        continue;
      }

      // Abierta: totales en vivo. Cerrada: totales congelados al cierre.
      let t: CajaTotals;
      if (session.status === 'open') {
        t = (await this.summarize(session)).totals;
      } else {
        t = {
          salesCount: session.salesCount ?? 0,
          salesTotal: session.salesTotal ?? 0,
          cashSalesTotal: session.cashSalesTotal ?? 0,
          movementsIn: session.movementsIn ?? 0,
          movementsOut: session.movementsOut ?? 0,
          expectedCash: session.expectedCash ?? 0,
        };
      }

      rows.push({
        sedeId: sede.id,
        sedeName: sede.name,
        status: session.status,
        sessionId: session.id,
        openingAmount: session.openingAmount,
        openedAt: session.openedAt,
        openedByEmail: session.openedByEmail,
        openedByName: session.openedByName,
        closedAt: session.closedAt,
        closedByEmail: session.closedByEmail,
        closedByName: session.closedByName,
        countedAmount: session.countedAmount,
        expectedCash: t.expectedCash,
        difference: session.difference,
        salesCount: t.salesCount,
        salesTotal: t.salesTotal,
        cashSalesTotal: t.cashSalesTotal,
        movementsIn: t.movementsIn,
        movementsOut: t.movementsOut,
      });
    }

    const totals = rows.reduce(
      (acc, r) => {
        acc.openCount += r.status === 'open' ? 1 : 0;
        acc.closedCount += r.status === 'closed' ? 1 : 0;
        acc.noneCount += r.status === 'none' ? 1 : 0;
        acc.openingTotal += r.openingAmount ?? 0;
        acc.salesCount += r.salesCount;
        acc.salesTotal += r.salesTotal;
        acc.cashSalesTotal += r.cashSalesTotal;
        acc.expectedCashTotal += r.expectedCash ?? 0;
        return acc;
      },
      {
        sedes: sedes.length,
        openCount: 0,
        closedCount: 0,
        noneCount: 0,
        openingTotal: 0,
        salesCount: 0,
        salesTotal: 0,
        cashSalesTotal: 0,
        expectedCashTotal: 0,
      },
    );

    return { date: dateStr, rows, totals };
  }

  /**
   * Efectivo en vivo de los turnos ABIERTOS del alcance (sin límite de día;
   * incluye turnos nocturnos). Es la fuente de verdad del efectivo para la
   * tesorería de Finanzas: `expectedCash` = lo que debería haber en cada cajón
   * ahora. No cuenta turnos cerrados (su efectivo se cuadra al cerrar).
   */
  async liveCash(user: JwtUser, sedeId?: string): Promise<CajaLiveCash> {
    const allowed = allowedSedeIds(user);
    let alcance: readonly string[] | null = null;
    if (sedeId) {
      assertSedeAccess(user, sedeId);
      alcance = [sedeId];
    } else if (allowed) {
      alcance = allowed;
    }
    const sessions = await this.sessions.listarAbiertas(alcance);
    if (sessions.length === 0) return { rows: [], total: 0 };

    const nameOf = await this.nombresDeSedes(sessions);

    const rows: CajaLiveCashRow[] = [];
    let total = 0;
    for (const s of sessions) {
      const { totals } = await this.summarize(s);
      rows.push({
        sedeId: s.sedeId,
        sedeName: nameOf.get(s.sedeId) ?? '—',
        sessionId: s.id,
        openingAmount: s.openingAmount,
        openedAt: s.openedAt,
        expectedCash: totals.expectedCash,
        salesTotal: totals.salesTotal,
      });
      total += totals.expectedCash;
    }
    return { rows, total: cop(total) };
  }

  /**
   * Cierres de caja (turnos cerrados) en un rango de fechas, por sede visible.
   * Cada fila usa los totales congelados al cierre → sirve como cuadro de
   * arqueos que "se queda viendo" cuánto dinero había en cada caja al cerrar.
   */
  async closings(
    user: JwtUser,
    query: { from?: string; to?: string },
  ): Promise<CajaClosingsReport> {
    const today = new Date().toLocaleDateString('en-CA');
    const from = /^\d{4}-\d{2}-\d{2}$/.test(query.from ?? '')
      ? (query.from as string)
      : today;
    const to = /^\d{4}-\d{2}-\d{2}$/.test(query.to ?? '')
      ? (query.to as string)
      : from;
    const start = new Date(`${from}T00:00:00`);
    const end = new Date(`${to}T23:59:59.999`);

    const sessions = await this.sessions.listarCerradas(
      { desde: start, hasta: end },
      allowedSedeIds(user),
    );

    const nameOf = await this.nombresDeSedes(sessions);

    const rows: CajaClosingRow[] = sessions.map((s) => ({
      sessionId: s.id,
      sedeId: s.sedeId,
      sedeName: nameOf.get(s.sedeId) ?? '—',
      openedAt: s.openedAt,
      closedAt: s.closedAt,
      closedByEmail: s.closedByEmail,
      closedByName: s.closedByName,
      openingAmount: s.openingAmount,
      salesCount: s.salesCount ?? 0,
      salesTotal: s.salesTotal ?? 0,
      cashSalesTotal: s.cashSalesTotal ?? 0,
      movementsIn: s.movementsIn ?? 0,
      movementsOut: s.movementsOut ?? 0,
      expectedCash: s.expectedCash ?? 0,
      countedAmount: s.countedAmount ?? 0,
      difference: s.difference ?? 0,
      toleranceApplied: s.toleranceApplied,
      withinTolerance: s.withinTolerance,
    }));

    const totals = rows.reduce(
      (a, r) => ({
        count: a.count + 1,
        openingTotal: a.openingTotal + r.openingAmount,
        salesTotal: a.salesTotal + r.salesTotal,
        expectedCash: a.expectedCash + r.expectedCash,
        countedAmount: a.countedAmount + r.countedAmount,
        difference: a.difference + r.difference,
      }),
      {
        count: 0,
        openingTotal: 0,
        salesTotal: 0,
        expectedCash: 0,
        countedAmount: 0,
        difference: 0,
      },
    );

    return { from, to, rows, totals };
  }

  private findOpen(sedeId: string): Promise<SesionCaja | null> {
    return this.sessions.buscarAbierta(sedeId);
  }

  /** Nombre de cada sede de estos turnos, por id. */
  private async nombresDeSedes(sessions: readonly SesionCaja[]): Promise<Map<string, string>> {
    const ids = [...new Set(sessions.map((s) => s.sedeId))];
    if (ids.length === 0) return new Map();
    const sedes = await this.sedes.list(ids);
    return new Map(sedes.map((s) => [s.id, s.name]));
  }

  /** Estado actual de la caja de una sede (abierta o no) con sus totales. */
  async current(sedeId: string, user: JwtUser) {
    assertSedeAccess(user, sedeId);
    const session = await this.findOpen(sedeId);
    if (!session) return { session: null, totals: null, movements: [] };
    const { totals, movements } = await this.summarize(session);
    return { session, totals, movements };
  }

  async open(dto: OpenCajaDto, user: JwtUser): Promise<SesionCaja> {
    assertSedeAccess(user, dto.sedeId);
    if (await this.findOpen(dto.sedeId)) {
      throw new ConflictException('Ya hay una caja abierta en esta sede');
    }
    try {
      return await this.sessions.abrir({
        sedeId: dto.sedeId,
        openingAmount: dto.openingAmount,
        openingBills: dto.openingBills,
        openingCoins: dto.openingCoins,
        openedById: user.userId,
        openedByEmail: user.email,
        openedByName: nombreVisible(user),
        openedAt: new Date(),
        note: dto.note,
      });
    } catch (err) {
      if (err instanceof CajaYaAbiertaError) {
        throw new ConflictException('Ya hay una caja abierta en esta sede');
      }
      throw err;
    }
  }

  async close(dto: CloseCajaDto, user: JwtUser): Promise<SesionCaja> {
    assertSedeAccess(user, dto.sedeId);
    const session = await this.findOpen(dto.sedeId);
    if (!session) {
      throw new NotFoundException('No hay una caja abierta en esta sede');
    }
    // No se cierra el turno con cuentas abiertas sin liquidar (contabilidad).
    const openOrders = await this.ventas.contarCuentasAbiertas(dto.sedeId);
    if (openOrders > 0) {
      throw new ConflictException(
        `Hay ${contar(openOrders, 'cuenta abierta', 'cuentas abiertas')} en esta sede. Cóbralas o ciérralas antes de cerrar la caja.`,
      );
    }
    const { totals } = await this.summarize(session);
    const difference =
      cop(dto.countedAmount - totals.expectedCash);

    // Tolerancia de descuadre (parámetro, override por sede si existe). Si el
    // descuadre la supera, se exige una nota que justifique el faltante/sobrante
    // antes de poder cerrar; dentro de la tolerancia el cierre pasa sin nota.
    const tolerance = await this.params.number(
      'caja.tolerancia_descuadre',
      2000,
      { sedeId: dto.sedeId },
    );
    const withinTolerance = Math.abs(difference) <= tolerance;
    if (!withinTolerance && !dto.note?.trim()) {
      throw new BadRequestException(
        `El descuadre de ${difference} supera la tolerancia de ${tolerance}. ` +
          'Escribe una nota que justifique la diferencia para cerrar la caja.',
      );
    }

    return this.sessions.cerrar(session.id, {
      closedAt: new Date(),
      closedById: user.userId,
      closedByEmail: user.email,
      closedByName: nombreVisible(user),
      countedAmount: dto.countedAmount,
      countedBills: dto.countedBills,
      countedCoins: dto.countedCoins,
      expectedCash: totals.expectedCash,
      difference,
      toleranceApplied: tolerance,
      withinTolerance,
      salesCount: totals.salesCount,
      salesTotal: totals.salesTotal,
      cashSalesTotal: totals.cashSalesTotal,
      movementsIn: totals.movementsIn,
      movementsOut: totals.movementsOut,
      closeNote: dto.note,
    });
  }

  async movement(
    dto: CajaMovementDto,
    user: JwtUser,
  ): Promise<MovimientoCaja> {
    assertSedeAccess(user, dto.sedeId);
    if (
      dto.type === 'sangria' &&
      !user.permissions.includes(PERMISSIONS.CAJA_SANGRIA)
    ) {
      throw new ForbiddenException('No tienes permiso para hacer sangrías');
    }
    const session = await this.findOpen(dto.sedeId);
    if (!session) {
      throw new NotFoundException('No hay una caja abierta en esta sede');
    }
    return this.movements.registrar({
      sessionId: session.id,
      sedeId: dto.sedeId,
      type: dto.type,
      amount: dto.amount,
      reason: dto.reason,
      note: dto.note,
      userId: user.userId,
      userEmail: user.email,
      userName: nombreVisible(user),
    });
  }

  /** Historial de turnos de la sede (abiertos y cerrados), paginado. */
  async history(sedeId: string, user: JwtUser, page = 1, limit = 20) {
    assertSedeAccess(user, sedeId);
    const capped = Math.min(Math.max(limit, 1), 100);
    const current = Math.max(page, 1);
    const { total, rows } = await this.sessions.historial(sedeId, current, capped);
    return { total, page: current, limit: capped, rows };
  }

  /** Calcula ventas y movimientos del turno para el arqueo. */
  private async summarize(
    session: SesionCaja,
  ): Promise<{ totals: CajaTotals; movements: MovimientoCaja[] }> {
    const [sales, movements] = await Promise.all([
      this.ventas.completadas(session.id),
      this.movements.listarDeSesion(session.id),
    ]);
    const salesTotal = sales.reduce((a, s) => a + s.total, 0);
    // El efectivo del cajón incluye lo cobrado encima del total: la propina
    // (`tip`) y el envío (`deliveryFee`). En una venta de contado todo el
    // monto a pagar entra al cajón; en un cobro mixto (ítem 6.9), solo la
    // parte en efectivo, neta del vuelto (`cashAmountOf`).
    const cashSalesTotal = sumBy(sales, (s) => cashAmountOf(s));
    const movementsIn = movements
      .filter((m) => m.type === 'in')
      .reduce((a, m) => a + m.amount, 0);
    const movementsOut = movements
      .filter((m) => m.type !== 'in')
      .reduce((a, m) => a + m.amount, 0);
    const expectedCash =
      session.openingAmount + cashSalesTotal + movementsIn - movementsOut;
    return {
      totals: {
        salesCount: sales.length,
        salesTotal,
        cashSalesTotal,
        movementsIn,
        movementsOut,
        expectedCash,
      },
      movements,
    };
  }
}

/** Por nombre, como el `sort({ name: 1 })` de Mongo (orden de código, sin locale). */
function porNombre(a: SedeData, b: SedeData): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}
