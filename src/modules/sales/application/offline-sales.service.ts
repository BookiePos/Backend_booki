import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { Model, Types } from 'mongoose';
import { DocumentoFiscalVentaService } from './documento-fiscal-venta.service';
import type { VentaData } from '../domain/venta';
import type { ReservaOfflineData } from '../domain/offline-registros';
import { esIdValido } from '../domain/id-valido';
import { ClaveDuplicadaError } from '../domain/repositories/errores';
import { CONTADOR_REPOSITORY, type ContadorRepository } from '../domain/repositories/contador.repository';
import { RESERVA_OFFLINE_REPOSITORY, type ReservaOfflineRepository } from '../domain/repositories/reserva-offline.repository';
import { RECLAMO_OFFLINE_REPOSITORY, type ReclamoOfflineRepository } from '../domain/repositories/reclamo-offline.repository';
import {
  CONFLICTO_OFFLINE_REPOSITORY,
  type ConflictoOfflineRepository,
} from '../domain/repositories/conflicto-offline.repository';
import { VENTA_REPOSITORY, type VentaRepository } from '../domain/repositories/venta.repository';
import {
  SESION_CAJA_REPOSITORY,
  type SesionCajaRepository,
} from '../../caja/domain/repositories/sesion-caja.repository';
import { InjectModel } from '@nestjs/mongoose';
import {
  CajaSession,
  CajaSessionDocument,
} from '../../caja/infrastructure/schemas/caja-session.schema';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { assertSedeAccess } from '../../core-auth/domain/sede-access';
import { PERMISSIONS } from '../../core-auth/domain/permissions';
import {
  OFFLINE_BLOCK_DEFAULT,
  OFFLINE_OVERRIDABLE,
  type OfflineConflictReason,
  OFFLINE_BLOCK_MAX,
  OFFLINE_PREFIX,
  formatOfflineNumber,
  offlineCounterId,
  offlineSaleViolations,
  parseOfflineNumber,
  reservationExpiresAt,
  soldAtEnTurno,
  soldAtIsPlausible,
} from '../domain/offline-sales';
import { SalesService } from './sales.service';
import { StockService } from '../../inventory/application/stock.service';
import { LedgerPostingService } from '../../core-ledger/application/ledger-posting.service';
import { fechaColombia } from '../../core-ledger/domain/fecha-contable';
import { cop, sumBy } from '../../finance/domain/money.util';
import { isOfflineConflict, offlineConflict } from './offline-conflict';
import {
  ReserveOfflineNumbersDto,
  SyncOfflineSaleDto,
} from './dto/offline-sale.dto';

/** Un candado en `processing` más viejo que esto es de una petición que murió. */
const CLAIM_STALE_MS = 2 * 60_000;
/** Candado de regularización de una petición que murió (como la llave de cobro). */
const REGULARIZANDO_STALE_MS = 2 * 60_000;
/** Faltantes que todavía no cierran: siguen en la bandeja. */
const FALTANTE_ABIERTO = ['pendiente', 'consumiendo', 'asiento_pendiente'];

export interface OfflineReservationView {
  reservationId: string;
  sedeId: string;
  cajaSessionId: string;
  prefix: string;
  from: number;
  to: number;
  createdAt?: Date;
  /** Pasada esta hora los números del bloque ya no sirven para cobrar (48 h). */
  expiresAt?: Date;
}

export interface OfflineSyncResult {
  /** `creada` la primera vez; `duplicada` si ese UUID ya estaba registrado. */
  status: 'creada' | 'duplicada';
  sale: VentaData;
}

/**
 * Ventas sin internet (ítem 6.3): reserva de consecutivos y sincronización.
 *
 * La venta en sí la registra `SalesService.create`, la misma de siempre:
 * inventario FEFO, asiento, turno de caja y arqueo salen igual que en una venta
 * en línea. Este servicio pone delante lo que la hace segura de reintentar:
 *
 * 1. El número tiene que ser de un bloque reservado por ESTE usuario en ESTA
 *    sede, y la fecha tiene que ser creíble para ese bloque.
 * 2. Un candado por UUID (índice único) se toma ANTES de tocar inventario. Un
 *    reenvío, o dos pestañas sincronizando a la vez, no vuelven a vender.
 * 3. Si el registro choca (turno cerrado, sin stock, producto inactivo, total
 *    distinto), el candado se suelta y el terminal guarda la venta en su
 *    bandeja con el motivo. Nada se pierde ni queda a medias.
 */
@Injectable()
export class OfflineSalesService {
  private readonly logger = new Logger(OfflineSalesService.name);

  constructor(
    @Inject(CONTADOR_REPOSITORY)
    private readonly contadores: ContadorRepository,
    @Inject(RESERVA_OFFLINE_REPOSITORY)
    private readonly reservas: ReservaOfflineRepository,
    @Inject(RECLAMO_OFFLINE_REPOSITORY)
    private readonly reclamos: ReclamoOfflineRepository,
    @Inject(VENTA_REPOSITORY)
    private readonly ventas: VentaRepository,
    /**
     * Turno de caja por id (abierto o cerrado) y su constancia offline: el
     * repositorio de caja aún no las expone, así que se lee el modelo de caja
     * solo para esos dos casos. Pendiente de moverse a `SesionCajaRepository`.
     */
    @InjectModel(CajaSession.name)
    private readonly cajaSessionModel: Model<CajaSessionDocument>,
    private readonly sales: SalesService,
    @Inject(CONFLICTO_OFFLINE_REPOSITORY)
    private readonly conflictos: ConflictoOfflineRepository,
    private readonly stock: StockService,
    private readonly ledgerPosting: LedgerPostingService,
    /** El turno abierto de la sede. */
    @Inject(SESION_CAJA_REPOSITORY)
    private readonly sesionesCaja: SesionCajaRepository,
    /** Documento fiscal (Fase 7): al final porque las pruebas construyen por posición. */
    @Optional()
    private readonly documentoFiscal?: DocumentoFiscalVentaService,
  ) {}

  /**
   * Entrega un bloque de consecutivos `FVC-` atado al turno abierto de la sede.
   * El rango sale de un único `$inc` atómico: dos terminales (o dos pestañas)
   * que piden a la vez reciben rangos disjuntos.
   */
  async reserve(
    dto: ReserveOfflineNumbersDto,
    user: JwtUser,
  ): Promise<OfflineReservationView> {
    assertSedeAccess(user, dto.sedeId);
    const caja = await this.sesionesCaja.buscarAbierta(dto.sedeId);
    if (!caja) {
      throw new BadRequestException(
        'Abre la caja de la sede antes de preparar el modo sin conexión',
      );
    }
    const count = Math.min(
      Math.max(dto.count ?? OFFLINE_BLOCK_DEFAULT, 1),
      OFFLINE_BLOCK_MAX,
    );
    const to = await this.contadores.siguiente(offlineCounterId(dto.sedeId), count);
    const from = to - count + 1;
    const doc = await this.reservas.crear({
      sedeId: dto.sedeId,
      cajaSessionId: caja.id,
      userId: user.userId,
      userEmail: user.email,
      deviceId: dto.deviceId,
      prefix: OFFLINE_PREFIX,
      from,
      to,
    });
    return this.view(doc);
  }

  /**
   * Reservas de la sede con lo que se usó de cada una: es la traza de la serie
   * de contingencia (qué número se entregó a quién y cuáles quedaron sin usar).
   */
  async listReservations(sedeId: string, user: JwtUser) {
    assertSedeAccess(user, sedeId);
    const reservas = await this.reservas.listarDeSede(sedeId, 50);
    const ids = reservas.map((r) => r.id);
    const usados = await this.reclamos.listarHechosDeReservas(ids);
    return reservas.map((r) => {
      const propios = usados
        .filter((c) => c.reservationId === r.id)
        .map((c) => c.saleNumber)
        .sort();
      return {
        ...this.view(r),
        userEmail: r.userEmail,
        deviceId: r.deviceId,
        used: propios,
        usedCount: propios.length,
        unusedCount: r.to - r.from + 1 - propios.length,
      };
    });
  }

  /**
   * Bandeja de conflictos de la sede guardada en el servidor: ventas cobradas
   * sin red que no se pudieron registrar. La ve quien autoriza anulaciones
   * (permiso en el controlador) y solo de sus sedes.
   */
  async listConflicts(sedeId: string, user: JwtUser) {
    assertSedeAccess(user, sedeId);
    return this.conflictos.listarAbiertos(sedeId, 200);
  }

  /**
   * Registra una venta offline. Idempotente por `offlineId`. Si choca, el
   * conflicto queda también en la bandeja del servidor.
   */
  async sync(dto: SyncOfflineSaleDto, user: JwtUser): Promise<OfflineSyncResult> {
    assertSedeAccess(user, dto.sale.sedeId);
    if (dto.override && !user.permissions.includes(PERMISSIONS.POS_VOID_AUTHORIZE)) {
      throw new ForbiddenException(
        'Registrar una venta offline con lo cobrado requiere autorizar anulaciones',
      );
    }
    // Con lo cobrado: manda lo que quedó en la bandeja del servidor, no el
    // cuerpo de esta petición (quien autoriza no puede cambiar precios, total,
    // líneas, fecha ni número de una venta que cobró otro).
    const efectivo = dto.override ? await this.desdeBandeja(dto) : dto;
    let r: OfflineSyncResult;
    try {
      r = await this.syncInterno(efectivo, user);
    } catch (err) {
      await this.guardarConflicto(efectivo, user, err);
      throw err;
    }
    await this.conflictos
      .resolver(dto.offlineId, r.sale.id, user.userId, new Date())
      .catch((e: Error) =>
        this.logger.warn(`No se pudo cerrar el conflicto offline ${dto.offlineId}: ${e.message}`),
      );
    return r;
  }

  /**
   * La venta tal como quedó en la bandeja del servidor, para registrarla con
   * lo cobrado. Exige un conflicto ABIERTO de la sede con motivo con salida
   * (precio, stock o producto inactivo) y que lo cobrado por línea más la
   * propina sume exacto el total del comprobante.
   */
  private async desdeBandeja(dto: SyncOfflineSaleDto): Promise<SyncOfflineSaleDto> {
    const c = await this.conflictos.buscarAbierto(dto.offlineId);
    if (
      !c ||
      c.sedeId !== dto.sale.sedeId ||
      !OFFLINE_OVERRIDABLE.includes(c.reason as OfflineConflictReason)
    ) {
      throw new ForbiddenException(
        'Solo se registra con lo cobrado una venta con un conflicto abierto de precio, stock o producto inactivo',
      );
    }
    const guardado = c.payload as unknown as SyncOfflineSaleDto;
    const precio = new Map((guardado.chargedLines ?? []).map((l) => [l.productId, l.unitPrice]));
    const sinPrecio = guardado.sale.lines.filter((l) => !precio.has(l.productId));
    if (sinPrecio.length > 0) {
      throw new BadRequestException(
        'El comprobante guardado no trae el precio cobrado de todas las líneas',
      );
    }
    // El INC de bolsas va aparte del precio (art. 512-15 ET): sin sumarlo, una
    // venta con bolsa nunca cuadraría con el comprobante.
    const bolsa = new Map(
      (guardado.chargedLines ?? []).map((l) => [l.productId, l.bagTaxUnit ?? 0]),
    );
    const cobrado =
      sumBy(guardado.sale.lines, (l) => cop(precio.get(l.productId)! * l.qty)) +
      sumBy(guardado.sale.lines, (l) => cop((bolsa.get(l.productId) ?? 0) * l.qty)) +
      cop(guardado.sale.tip ?? 0);
    if (cobrado !== cop(guardado.expectedGrandTotal)) {
      throw new BadRequestException(
        `Lo cobrado por línea más la propina (${cobrado}) no suma el total del comprobante (${cop(guardado.expectedGrandTotal)})`,
      );
    }
    return { ...guardado, offlineId: c.id, override: true };
  }

  /**
   * Faltantes de stock de ventas offline autorizadas que siguen sin
   * regularizar en la sede. Los ve quien autoriza anulaciones.
   */
  async listFaltantes(sedeId: string, user: JwtUser) {
    assertSedeAccess(user, sedeId);
    const ventas = await this.ventas.listarConFaltantes(sedeId, FALTANTE_ABIERTO, 200);
    return ventas.map((v) => ({
      saleId: v.id,
      saleNumber: v.saleNumber,
      soldAt: v.soldAt,
      cashierEmail: v.cashierEmail,
      faltantes: (v.offlineOverride?.faltantes ?? [])
        .filter((f) => FALTANTE_ABIERTO.includes(f.status ?? ''))
        .map((f) => ({
          status: f.status,
          productId: f.productId,
          qty: f.qty,
          unitCost: f.unitCost ?? 0,
          cost: f.cost ?? 0,
        })),
    }));
  }

  /**
   * Regulariza los faltantes de una venta: el stock que faltaba ya entró
   * (compra o ajuste) y ahora se saca con sus lotes reales; el asiento cierra
   * la puente 143595 por lo estimado contra 1435 por lo real y la diferencia
   * va a 6135. Una vez por venta (candado); sin stock suficiente, 400.
   */
  async regularizarFaltantes(saleId: string, user: JwtUser) {
    if (!esIdValido(saleId)) throw new BadRequestException('Venta inválida');
    const venta = await this.ventas.buscarPorId(saleId);
    if (!venta) throw new BadRequestException('Venta no encontrada');
    assertSedeAccess(user, venta.sedeId);
    const abiertos = (venta.offlineOverride?.faltantes ?? []).filter((f) =>
      FALTANTE_ABIERTO.includes(f.status ?? ''),
    );
    if (abiertos.length === 0) {
      throw new BadRequestException('La venta no tiene faltantes pendientes');
    }
    // Candado por venta con vida de 2 min (como la llave de cobro): si la
    // petición que lo tomó murió, se puede volver a intentar.
    const tomada = await this.ventas.tomarRegularizacion(
      venta.id,
      new Date(),
      new Date(Date.now() - REGULARIZANDO_STALE_MS),
    );
    if (!tomada) {
      throw new BadRequestException('Esta venta ya se está regularizando o está anulada');
    }
    const id = venta.id;
    const marcar = (
      desde: 'pendiente' | 'consumiendo' | 'asiento_pendiente',
      hacia: 'pendiente' | 'consumiendo' | 'asiento_pendiente' | 'regularizado',
      extra: { realCost?: number; regularizadoAt?: Date; regularizadoPor?: string } = {},
      productId?: string,
    ) => this.ventas.marcarFaltantes(id, desde, hacia, extra, productId);
    try {
      const faltantes = tomada.offlineOverride?.faltantes ?? [];
      // Una corrida anterior marcó `consumiendo` y murió: no se sabe si el
      // stock alcanzó a salir. Sacarlo otra vez lo duplicaría; se concilia a
      // mano mirando el kardex.
      if (faltantes.some((f) => f.status === 'consumiendo')) {
        this.logger.error(
          `CONCILIAR: la regularización de ${venta.saleNumber} (${id}) quedó a medias al sacar stock; revisa el kardex antes de marcarla`,
        );
        throw new ConflictException(
          'Una regularización anterior de esta venta quedó a medias al sacar el stock. Revisa el kardex (razón «regularizacion_offline») antes de reintentar.',
        );
      }

      const pendientes = faltantes.filter((f) => f.status === 'pendiente');
      const consumidos: { cost: number; realCost: number }[] = [];
      if (pendientes.length > 0) {
        // Marca intermedia ANTES de tocar el inventario: un reintento que la
        // encuentre no vuelve a sacar stock.
        await marcar('pendiente', 'consumiendo');
        let salida: Awaited<ReturnType<StockService['consumeLines']>>;
        try {
          salida = await this.stock.consumeLines(
            'adjust_out',
            venta.sedeId,
            pendientes.map((f) => ({ productId: f.productId, qty: f.qty })),
            user,
            {
              reason: 'regularizacion_offline',
              note: `Faltante de la venta ${venta.saleNumber} cobrada sin conexión`,
            },
          );
        } catch (err) {
          await marcar('consumiendo', 'pendiente');
          throw new BadRequestException(
            `Primero registra la compra o el ajuste que trae ese stock: ${(err as Error).message}`,
          );
        }
        for (const [i, f] of pendientes.entries()) {
          const realCost = sumBy(salida[i]?.portions ?? [], (p) =>
            cop(p.qty * (p.lot?.unitCost ?? 0)),
          );
          await marcar('consumiendo', 'asiento_pendiente', { realCost }, f.productId);
          consumidos.push({ cost: f.cost ?? 0, realCost });
        }
      }
      const porAsentar = [
        ...faltantes
          .filter((f) => f.status === 'asiento_pendiente')
          .map((f) => ({ cost: f.cost ?? 0, realCost: f.realCost ?? 0 })),
        ...consumidos,
      ];
      const estimado = sumBy(porAsentar, (f) => f.cost);
      const real = sumBy(porAsentar, (f) => f.realCost);
      const ok = await this.ledgerPosting.postRegularizacionFaltante({
        saleId: id,
        number: venta.saleNumber,
        date: fechaColombia(),
        sedeId: venta.sedeId,
        estimado,
        real,
        userEmail: user.email,
      });
      if (!ok) {
        // El stock ya salió; falta el asiento. Queda `asiento_pendiente` y el
        // siguiente intento solo postea (sin volver a sacar stock).
        this.logger.error(
          `CONCILIAR: la regularización de ${venta.saleNumber} (${id}) sacó el stock pero no posteó el asiento; queda asiento_pendiente`,
        );
        return { saleId: id, estimado, real, asientoPendiente: true };
      }
      await marcar('asiento_pendiente', 'regularizado', {
        regularizadoAt: new Date(),
        regularizadoPor: user.email,
      });
      return { saleId: id, estimado, real };
    } finally {
      await this.ventas.soltarRegularizacion(id);
    }
  }

  /** Deja el conflicto en la bandeja del servidor (best-effort). */
  private async guardarConflicto(
    dto: SyncOfflineSaleDto,
    user: JwtUser,
    err: unknown,
  ): Promise<void> {
    if (!isOfflineConflict(err)) return;
    const body = err.getResponse() as { reason?: string; message?: string };
    if (!body.reason || body.reason === 'EN_PROCESO') return;
    try {
      // La bandeja es de quien cobró: otro usuario (o quien autoriza, al
      // reintentar con lo cobrado) no puede reescribir su venta ni su motivo.
      const previo = await this.conflictos.buscarPorId(dto.offlineId);
      if (previo && (dto.override || previo.userId !== user.userId)) return;
      await this.conflictos.guardarAbierto(dto.offlineId, {
        sedeId: dto.sale.sedeId,
        saleNumber: dto.saleNumber,
        reason: body.reason,
        message: body.message ?? body.reason,
        userId: user.userId,
        userEmail: user.email,
        soldAt: new Date(dto.soldAt),
        expectedGrandTotal: dto.expectedGrandTotal,
        payload: JSON.parse(JSON.stringify(dto)) as Record<string, unknown>,
      });
    } catch (e) {
      // La copia del terminal sigue: perder la del servidor no pierde la venta.
      this.logger.warn(
        `No se pudo guardar el conflicto offline ${dto.offlineId}: ${(e as Error).message}`,
      );
    }
  }

  private async syncInterno(
    dto: SyncOfflineSaleDto,
    user: JwtUser,
  ): Promise<OfflineSyncResult> {
    const sedeId = dto.sale.sedeId;

    const prohibido = offlineSaleViolations(dto.sale);
    if (prohibido.length > 0) {
      throw offlineConflict('NO_PERMITIDA_OFFLINE', prohibido.join('. '));
    }

    // Ya registrada (reenvío): se devuelve la misma venta, sin tocar nada.
    const previa = await this.ventaPrevia(dto.offlineId, sedeId);
    if (previa) return { status: 'duplicada', sale: previa };

    const reserva = await this.reservas.buscar(dto.reservationId, sedeId);
    const n = parseOfflineNumber(dto.saleNumber);
    if (!reserva || n === null || n < reserva.from || n > reserva.to) {
      throw offlineConflict(
        'NUMERO_INVALIDO',
        `El consecutivo ${dto.saleNumber} no pertenece a una reserva de esta sede`,
      );
    }
    // El número es de quien lo reservó. La excepción es quien autoriza
    // anulaciones registrando con lo cobrado (permiso ya exigido en `sync`):
    // resuelve desde la bandeja del servidor la venta de otro cajero.
    if (reserva.userId !== user.userId && !dto.override) {
      throw offlineConflict(
        'NUMERO_INVALIDO',
        `El consecutivo ${dto.saleNumber} se reservó para otro usuario`,
      );
    }
    const soldAt = new Date(dto.soldAt);
    if (!soldAtIsPlausible(soldAt, reserva.createdAt ?? new Date(0), new Date())) {
      throw offlineConflict(
        'FECHA_INVALIDA',
        'La fecha de la venta no cuadra con la reserva de su consecutivo',
      );
    }

    // Turno: el de la reserva, y el cobro tiene que caer entre su apertura y
    // su cierre. Si ya se cerró, solo entra al abierto si quien sincroniza lo
    // pide desde la bandeja (el efectivo está en el cajón actual).
    let cajaSessionId = reserva.cajaSessionId;
    let turnoOrigenId: string | undefined;
    const turnoReserva = await this.cajaSessionModel
      .findOne({ _id: reserva.cajaSessionId })
      .exec();
    if (
      turnoReserva?.openedAt &&
      !soldAtEnTurno(
        soldAt,
        turnoReserva.openedAt,
        turnoReserva.status === 'open' ? undefined : turnoReserva.closedAt,
      )
    ) {
      throw offlineConflict(
        'FECHA_INVALIDA',
        'La fecha de la venta queda fuera del turno de caja de su reserva',
      );
    }
    if (!turnoReserva || turnoReserva.status !== 'open') {
      if (!dto.useOpenShift) {
        throw offlineConflict(
          'TURNO_CERRADO',
          'El turno de caja en el que se cobró esta venta ya se cerró',
        );
      }
      const abierto = await this.sesionesCaja.buscarAbierta(sedeId);
      if (!abierto) {
        throw offlineConflict(
          'TURNO_CERRADO',
          'No hay un turno de caja abierto en la sede para registrar la venta',
        );
      }
      cajaSessionId = abierto.id;
      turnoOrigenId = reserva.cajaSessionId;
    }

    // Con lo cobrado: el precio por producto que salió en el comprobante.
    const chargedPrices = dto.override
      ? Object.fromEntries(
          (dto.chargedLines ?? []).map((l) => [l.productId, l.unitPrice]),
        )
      : undefined;
    const chargedBagTax = dto.override
      ? Object.fromEntries(
          (dto.chargedLines ?? [])
            .filter((l) => l.bagTaxUnit !== undefined)
            .map((l) => [l.productId, l.bagTaxUnit!]),
        )
      : undefined;

    await this.tomarCandado(dto, reserva.id, user);

    let sale: VentaData;
    try {
      sale = await this.sales.create(dto.sale, user, undefined, {
        offline: {
          offlineId: dto.offlineId,
          saleNumber: formatOfflineNumber(n),
          soldAt,
          cajaSessionId,
          expectedGrandTotal: dto.expectedGrandTotal,
          turnoOrigenId,
          chargedPrices,
          chargedBagTax,
          // La venta es de quien la cobró (dueño de la reserva).
          cajero: { userId: reserva.userId, email: reserva.userEmail },
          override: dto.override
            ? { byUserId: user.userId, byEmail: user.email, at: new Date() }
            : undefined,
        },
      });
    } catch (err) {
      // La venta no se registró: se suelta el candado para poder reintentar
      // desde la bandeja con el mismo UUID.
      await this.reclamos.soltarEnProceso(dto.offlineId);
      throw this.clasificar(err);
    }

    await this.reclamos.marcarHecho(dto.offlineId, sale.id);
    if (turnoOrigenId) {
      // El efectivo de esta venta se contó en el cajón de un turno que ya se
      // cerró (su arqueo pudo dar sobrante) y la venta entra a este. Solo se
      // deja constancia en el turno: no se inventan asientos ni movimientos;
      // el traslado entre arqueos lo concilia quien cierra.
      await this.cajaSessionModel
        .updateOne(
          { _id: new Types.ObjectId(cajaSessionId) },
          {
            $push: {
              offlineNotes:
                `${formatOfflineNumber(n)} se cobró sin conexión en el turno ${turnoOrigenId}, ` +
                `ya cerrado: su efectivo (${dto.expectedGrandTotal} COP) pudo quedar contado en ese arqueo.`,
            },
          },
        )
        .exec()
        .catch((e: Error) =>
          this.logger.warn(`No se pudo anotar el turno de ${dto.offlineId}: ${e.message}`),
        );
    }
    // Venta sin conexión: el navegador no tenía el PIN, así que no hay CUDE.
    // No se emite aquí; queda pendiente de contingencia 07 (Fase 9).
    if (this.documentoFiscal && dto.sale.documentoFiscal) {
      await this.documentoFiscal.alCobrar(sale, dto.sale.documentoFiscal, user, {
        offline: true,
      });
    }
    return { status: 'creada', sale };
  }

  /**
   * La venta de este UUID si ya existe. Un candado `done` la referencia; uno en
   * `processing` reciente es otra petición en curso; uno viejo es de una
   * petición que murió, y se mira si alcanzó a crear la venta.
   */
  private async ventaPrevia(
    offlineId: string,
    sedeId: string,
  ): Promise<VentaData | null> {
    const venta = await this.ventas.buscarPorLlave(offlineId);
    if (venta) {
      if (venta.sedeId !== sedeId) {
        throw new ForbiddenException('Esa venta es de otra sede');
      }
      await this.reclamos.marcarHecho(offlineId, venta.id);
      return venta;
    }
    const candado = await this.reclamos.buscarPorId(offlineId);
    if (!candado) return null;
    const edad = Date.now() - (candado.createdAt?.getTime() ?? 0);
    if (candado.status === 'processing' && edad < CLAIM_STALE_MS) {
      throw offlineConflict('EN_PROCESO', 'Esta venta se está registrando; reintenta en un momento');
    }
    // `done` sin venta (borrada a mano) o `processing` huérfano: se libera.
    this.logger.warn(`Candado offline ${offlineId} sin venta; se libera para reintentar`);
    await this.reclamos.eliminar(offlineId);
    return null;
  }

  private async tomarCandado(
    dto: SyncOfflineSaleDto,
    reservationId: string,
    user: JwtUser,
  ): Promise<void> {
    try {
      await this.reclamos.tomar({
        id: dto.offlineId,
        sedeId: dto.sale.sedeId,
        saleNumber: dto.saleNumber,
        reservationId,
        userId: user.userId,
      });
    } catch (err) {
      if (!(err instanceof ClaveDuplicadaError)) throw err;
      if (err.restriccion === 'candado_offline_numero') {
        throw offlineConflict(
          'NUMERO_USADO',
          `El consecutivo ${dto.saleNumber} ya lo usó otra venta`,
        );
      }
      // Mismo UUID tomado entre la consulta y el insert: otra petición en curso.
      throw offlineConflict('EN_PROCESO', 'Esta venta se está registrando; reintenta en un momento');
    }
  }

  /** Lleva un rechazo de la venta a un conflicto con motivo; lo demás sube igual. */
  private clasificar(err: unknown): unknown {
    if (isOfflineConflict(err)) return err;
    if (err instanceof HttpException && err.getStatus() >= 400 && err.getStatus() < 500) {
      return offlineConflict('RECHAZADA', err.message);
    }
    // 5xx / caída de base: el terminal la deja pendiente y reintenta.
    return err;
  }

  private view(r: ReservaOfflineData): OfflineReservationView {
    return {
      reservationId: r.id,
      sedeId: r.sedeId,
      cajaSessionId: r.cajaSessionId,
      prefix: r.prefix,
      from: r.from,
      to: r.to,
      createdAt: r.createdAt,
      expiresAt: r.createdAt ? reservationExpiresAt(r.createdAt) : undefined,
    };
  }
}
