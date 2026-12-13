import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AsientoYaReversadoError,
  OrigenVivoDuplicadoError,
  type AsientoData,
  type CuentaContable,
} from '../domain/asiento';
import {
  ASIENTO_REPOSITORY,
  type AsientoRepository,
} from '../domain/repositories/asiento.repository';
import {
  CUENTA_CONTABLE_REPOSITORY,
  type CuentaContableRepository,
} from '../domain/repositories/cuenta-contable.repository';
import {
  ACCOUNT_TYPE_LABELS,
  AccountType,
  NATURAL_SIDE,
  SEED_ACCOUNTS,
  ACC,
  ORIGENES_IVA_INC_VIEJO,
  cuentaVigente,
} from '../domain/ledger.constants';
import { cop, sumBy } from '../../finance/domain/money.util';
import { esOrigenReservado } from '../domain/journal-entry.indices';
import { CreateAccountDto, CreateJournalEntryDto } from './dto/ledger.dto';
import { fechaColombia, fechaDeReversa } from '../domain/fecha-contable';
import {
  ORIGEN_CIERRE,
  ORIGENES_CIERRE,
  SaldoResultado,
} from '../domain/cierre-anual';

/** Renglón normalizado para postear un asiento (uso programático). */
export interface PostLine {
  accountCode: string;
  debit?: number;
  credit?: number;
  sedeId?: string;
  memo?: string;
}

export interface PostEntryInput {
  date: string;
  sourceType: string;
  sourceId?: string;
  memo?: string;
  lines: PostLine[];
  createdByEmail?: string;
}

/**
 * El asiento ya tiene su contra-asiento. Es un 400 para la API, pero quien
 * reversa por origen (anular una venta, editar un gasto) lo toma como hecho.
 */
export class AsientoYaReversadoException extends BadRequestException {
  constructor() {
    super('Este asiento ya fue reversado');
  }
}

export interface TrialBalanceRow {
  code: string;
  name: string;
  type: AccountType;
  typeLabel: string;
  debit: number;
  credit: number;
  balance: number;
}

@Injectable()
export class LedgerService {
  constructor(
    @Inject(CUENTA_CONTABLE_REPOSITORY)
    private readonly accounts: CuentaContableRepository,
    @Inject(ASIENTO_REPOSITORY)
    private readonly entries: AsientoRepository,
  ) {}

  // ── Plan de cuentas ─────────────────────────────────────────────────────────

  /**
   * Asegura que el plan base exista, cuenta por cuenta. Antes solo sembraba si
   * la empresa no tenía ninguna cuenta `system`, así que una empresa creada
   * con un plan anterior nunca recibía las cuentas nuevas (2408/2495) y `post`
   * fallaba con «Cuentas inexistentes», error que `safePost` se traga: la venta
   * quedaba sin asiento en silencio.
   *
   * Upsert por código con `$setOnInsert`: inserta solo lo que falta y nunca
   * pisa una cuenta existente (nombre, tipo ni estado). Es idempotente y
   * tolera dos requests sembrando a la vez (el `code` es único).
   */
  private async seedAccounts(): Promise<void> {
    await this.accounts.asegurarPlanBase(SEED_ACCOUNTS);
  }

  async listAccounts(): Promise<CuentaContable[]> {
    await this.seedAccounts();
    return this.accounts.listar();
  }

  async createAccount(dto: CreateAccountDto): Promise<CuentaContable> {
    await this.seedAccounts();
    const exists = await this.accounts.existe(dto.code);
    if (exists) {
      throw new BadRequestException(`La cuenta ${dto.code} ya existe`);
    }
    return this.accounts.crear({
      code: dto.code,
      name: dto.name,
      type: dto.type,
      system: false,
      active: true,
    });
  }

  // ── Asientos ────────────────────────────────────────────────────────────────

  /**
   * Postea un asiento validando balance y existencia de cuentas. Es el único
   * punto de entrada para escribir en el ledger (desde la API o desde otros
   * módulos). No edita jamás un asiento existente.
   *
   * Idempotente por (sourceType, sourceId): si ya hay un asiento vivo de ese
   * origen, el índice único rechaza el nuevo y se devuelve el existente. Dos
   * posteos simultáneos del mismo origen los separa el índice (no una búsqueda
   * previa); y cada uno saca su propio consecutivo del contador atómico.
   */
  post(input: PostEntryInput): Promise<AsientoData> {
    return this.escribir(input, 'idempotente');
  }

  private async escribir(
    input: PostEntryInput,
    siDuplicado: 'idempotente' | 'conflicto',
  ): Promise<AsientoData> {
    await this.seedAccounts();
    if (!input.lines || input.lines.length < 2) {
      throw new BadRequestException('Un asiento requiere al menos 2 renglones');
    }

    const codes = [...new Set(input.lines.map((l) => l.accountCode))];
    const found = await this.accounts.buscarPorCodigos(codes);
    const byCode = new Map(found.map((a) => [a.code, a]));
    const missing = codes.filter((c) => !byCode.has(c));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Cuentas inexistentes: ${missing.join(', ')}`,
      );
    }

    let totalDebit = 0;
    let totalCredit = 0;
    const lines = input.lines.map((l) => {
      const debit = cop(l.debit ?? 0);
      const credit = cop(l.credit ?? 0);
      if (debit < 0 || credit < 0) {
        throw new BadRequestException('Los montos no pueden ser negativos');
      }
      if ((debit > 0 && credit > 0) || (debit === 0 && credit === 0)) {
        throw new BadRequestException(
          'Cada renglón usa débito O crédito (uno mayor que cero)',
        );
      }
      totalDebit += debit;
      totalCredit += credit;
      const account = byCode.get(l.accountCode)!;
      return {
        accountCode: account.code,
        accountName: account.name,
        debit,
        credit,
        sedeId: l.sedeId || undefined,
        memo: l.memo,
      };
    });

    if (totalDebit !== totalCredit) {
      throw new BadRequestException(
        `Asiento descuadrado: débitos ${totalDebit} ≠ créditos ${totalCredit}`,
      );
    }

    try {
      return await this.entries.registrar({
        date: input.date,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        memo: input.memo,
        lines,
        totalDebit,
        totalCredit,
        createdByEmail: input.createdByEmail,
      });
    } catch (err) {
      if (!input.sourceId || !(err instanceof OrigenVivoDuplicadoError)) throw err;
      if (siDuplicado === 'conflicto') {
        throw new ConflictException(
          `Ya hay un asiento vigente con el origen ${input.sourceType} ${input.sourceId}. Revérsalo o usa otra referencia.`,
        );
      }
      const existente = await this.findBySource(
        input.sourceType,
        input.sourceId,
      );
      if (!existente) throw err;
      return existente;
    }
  }

  async postFromDto(
    dto: CreateJournalEntryDto,
    userEmail?: string,
  ): Promise<AsientoData> {
    const sourceType = dto.sourceType ?? 'manual';
    if (esOrigenReservado(sourceType)) {
      throw new BadRequestException(
        `El origen «${sourceType}» lo usa el sistema; un asiento manual no puede llevarlo.`,
      );
    }
    await this.assertAnioAbierto(dto.date);
    return this.escribir(
      {
        date: dto.date,
        sourceType,
        sourceId: dto.sourceId,
        memo: dto.memo,
        lines: dto.lines,
        createdByEmail: userEmail,
      },
      'conflicto',
    );
  }

  async listEntries(query: {
    from?: string;
    to?: string;
    sourceType?: string;
    accountCode?: string;
    limit?: number;
    /**
     * Alcance por sede: solo asientos cuyos renglones caen TODOS en estas sedes.
     * Lista vacía (o sin ids válidos) devuelve [] sin consultar.
     */
    sedeIds?: readonly string[];
  }): Promise<AsientoData[]> {
    const limit = Math.min(Math.max(query.limit ?? 200, 1), 1000);
    return this.entries.listar({ ...query, limit });
  }

  async getEntry(id: string): Promise<AsientoData> {
    const entry = await this.entries.buscarPorId(id);
    if (!entry) throw new NotFoundException('Asiento no encontrado');
    return entry;
  }

  /**
   * IVA descontable de las recepciones de compra en el rango+sede: débitos
   * menos créditos a la 2408 de `purchase_receipt` y de sus contra-asientos.
   * Es la única constancia persistida del IVA de cada recepción. Lo lee el P&L.
   */
  async ivaDescontableDeCompras(
    range: { from: string; to: string },
    sedeIds: string[] | null,
  ): Promise<number> {
    const todos = await this.entries.renglonesDeOrigenes(
      range,
      ['purchase_receipt', 'reversal:purchase_receipt'],
      ACC.IVA_POR_PAGAR,
    );
    const sedes = sedeIds ? new Set(sedeIds) : null;
    const lines = todos
      .filter(
        (l) =>
          l.accountCode === ACC.IVA_POR_PAGAR &&
          (!sedes || (l.sedeId != null && sedes.has(l.sedeId))),
      );
    return sumBy(lines, (l) => (l.debit || 0) - (l.credit || 0));
  }

  /**
   * Asiento VIVO de un evento de negocio (original y sin reversar), si existe.
   * Un original reversado no cuenta: tras editar un gasto su asiento viejo
   * queda reversado y el nuevo debe poder postearse.
   */
  async findBySource(
    sourceType: string,
    sourceId: string,
  ): Promise<AsientoData | null> {
    return this.entries.buscarVivoPorOrigen(sourceType, sourceId);
  }

  /** Reversa el asiento de un evento de negocio (p.ej. al anular una venta). */
  async reverseBySource(
    sourceType: string,
    sourceId: string,
    userEmail?: string,
  ): Promise<AsientoData | null> {
    const entry = await this.findBySource(sourceType, sourceId);
    if (!entry || entry.reversedBy) return null;
    try {
      return await this.reverse(entry.id, userEmail);
    } catch (err) {
      // Ya tiene su contra-asiento (otra reversa ganó la carrera, o una
      // anterior lo creó y no alcanzó a marcar el original: `reverse` ya
      // reparó el puntero). Si no se pudo reparar, el error sube y queda
      // pendiente de conciliar.
      if (err instanceof AsientoYaReversadoException) return null;
      throw err;
    }
  }

  /**
   * Reversa un asiento con un contra-asiento (débitos/créditos intercambiados).
   *
   * Su fecha la decide `fechaDeReversa`: la del original si es del mes en
   * curso; hoy si es de un mes anterior (orden cronológico, C. Co. art. 57;
   * E.T. art. 484), o la que se pida entre ambas. El P&L de finanzas no sigue
   * ese criterio en todo: ver la nota de `finance/domain/actuals.ts`.
   */
  async reverse(
    id: string,
    userEmail?: string,
    fechaPedida?: string,
    opciones: { reabriendoCierre?: boolean } = {},
  ): Promise<AsientoData> {
    const original = await this.getEntry(id);
    if (original.reversalOf) {
      throw new BadRequestException('No se reversa un contra-asiento');
    }
    if (original.reversedBy) {
      throw new AsientoYaReversadoException();
    }
    // El cierre anual se deshace entero y en orden (traslado y cierre, con su
    // propia fecha) desde «Reabrir el año»; reversar uno solo dejaría el año
    // a medio cerrar y la reversa con fecha de hoy ensuciaría el año en curso.
    const esCierre = ORIGENES_CIERRE.includes(original.sourceType);
    if (esCierre && !opciones.reabriendoCierre) {
      throw new BadRequestException(
        'El cierre anual no se reversa asiento por asiento: usa «Reabrir el año» en Contabilidad.',
      );
    }
    const fecha = fechaDeReversa(original.date, fechaColombia(), fechaPedida);
    if ('error' in fecha) throw new BadRequestException(fecha.error);
    if (!esCierre) await this.assertAnioAbierto(fecha.fecha);
    try {
      return await this.entries.reversar(original.id, {
        date: fecha.fecha,
        sourceType: `reversal:${original.sourceType}`,
        sourceId: original.sourceId,
        memo: `Reversa de ${original.number} del ${original.date}${original.memo ? ` — ${original.memo}` : ''}`,
        // Un asiento posteado con el plan viejo (IVA/INC en 2367/2368) se
        // reversa contra la cuenta PUC vigente: la reclasificación ya movió ese
        // saldo, y devolverlo a la vieja la dejaría con un saldo deudor falso.
        // Solo los asientos automáticos de venta: en uno manual la 2367/2368 es
        // ReteIVA/ReteICA real y se reversa contra la misma cuenta.
        lines: original.lines.map((l) => {
          const code = ORIGENES_IVA_INC_VIEJO.includes(original.sourceType)
            ? cuentaVigente(l.accountCode)
            : l.accountCode;
          return {
            accountCode: code,
            accountName:
              code === l.accountCode
                ? l.accountName
                : (SEED_ACCOUNTS.find((a) => a.code === code)?.name ??
                  l.accountName),
            debit: l.credit,
            credit: l.debit,
            sedeId: l.sedeId,
            memo: l.memo,
          };
        }),
        totalDebit: original.totalCredit,
        totalCredit: original.totalDebit,
        createdByEmail: userEmail,
      });
    } catch (err) {
      // El repositorio ya reparó, si hacía falta, el puntero del original.
      if (err instanceof AsientoYaReversadoError) throw new AsientoYaReversadoException();
      throw err;
    }
  }

  // ── Cierre anual (R4, revisión contable 1.16) ───────────────────────────────

  /** ¿El año tiene su asiento de cierre vivo? */
  async anioCerrado(anio: number): Promise<boolean> {
    return (await this.findBySource(ORIGEN_CIERRE, String(anio))) !== null;
  }

  /**
   * Un año cerrado no recibe asientos manuales ni reversas con su fecha: el
   * ajuste va al periodo abierto, o se reabre el año (que es una decisión
   * explícita, con su rastro en el libro).
   */
  private async assertAnioAbierto(fecha: string): Promise<void> {
    const anio = Number(fecha.slice(0, 4));
    if (Number.isInteger(anio) && (await this.anioCerrado(anio))) {
      throw new BadRequestException(
        `El año ${anio} está cerrado: registra el ajuste con una fecha del periodo abierto o reabre el año en Contabilidad.`,
      );
    }
  }

  /**
   * Saldo de cada cuenta de resultados (ingreso y gasto) por sede, con todo
   * lo posteado hasta `hasta` inclusive. Lo usa el cierre anual: la sede de
   * cada renglón se conserva para que los informes por sede sigan cuadrando.
   */
  async saldosDeResultado(hasta: string): Promise<SaldoResultado[]> {
    await this.seedAccounts();
    const grouped = await this.entries.totalesPorCuentaYSede(hasta);
    const tipos = new Map(
      (await this.listAccounts()).map((a) => [a.code, a.type]),
    );
    const out: SaldoResultado[] = [];
    for (const g of grouped) {
      const type = tipos.get(g.code);
      if (type !== 'income' && type !== 'expense') continue;
      if (g.debit === g.credit) continue;
      out.push({
        code: g.code,
        type,
        sedeId: g.sedeId,
        debit: g.debit,
        credit: g.credit,
      });
    }
    return out;
  }

  /** Años (YYYY) con algún asiento, de menor a mayor. */
  async aniosConMovimiento(): Promise<number[]> {
    return this.entries.aniosConMovimiento();
  }

  // ── Reportes base ────────────────────────────────────────────────────────────

  /** Balance de comprobación: débitos/créditos y saldo por cuenta en el rango. */
  async trialBalance(query: {
    from?: string;
    to?: string;
    sedeId?: string;
    /** Orígenes que no cuentan (el estado de resultados excluye el cierre anual). */
    excluirOrigenes?: readonly string[];
  }): Promise<{
    from?: string;
    to?: string;
    rows: TrialBalanceRow[];
    totalDebit: number;
    totalCredit: number;
    balanced: boolean;
  }> {
    await this.seedAccounts();
    const grouped = await this.entries.totalesPorCuenta(query);
    const accounts = await this.listAccounts();
    const byCode = new Map(grouped.map((g) => [g.code, g]));

    let totalDebit = 0;
    let totalCredit = 0;
    const rows: TrialBalanceRow[] = [];
    for (const acc of accounts) {
      const g = byCode.get(acc.code);
      if (!g || (g.debit === 0 && g.credit === 0)) continue;
      const natural = NATURAL_SIDE[acc.type];
      const balance =
        natural === 'debit' ? g.debit - g.credit : g.credit - g.debit;
      totalDebit += g.debit;
      totalCredit += g.credit;
      rows.push({
        code: acc.code,
        name: acc.name,
        type: acc.type,
        typeLabel: ACCOUNT_TYPE_LABELS[acc.type],
        debit: g.debit,
        credit: g.credit,
        balance,
      });
    }
    return {
      from: query.from,
      to: query.to,
      rows,
      totalDebit,
      totalCredit,
      balanced: totalDebit === totalCredit,
    };
  }
}
