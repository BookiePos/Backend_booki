import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { LiquidacionPlataformaData } from '../domain/liquidacion-plataforma';
import {
  LIQUIDACION_PLATAFORMA_REPOSITORY,
  type LiquidacionPlataformaRepository,
} from '../domain/repositories/liquidacion-plataforma.repository';
import { VENTA_REPOSITORY, type VentaRepository } from '../domain/repositories/venta.repository';
import { esIdValido } from '../domain/id-valido';
import { SedesService } from '../../sedes/application/sedes.service';
import { CreatePlatformSettlementDto } from './dto/platform-orders.dto';
import {
  PLATFORM_LABELS,
  PlatformCode,
  fechaContablePedido,
  platformReceivable,
  validateSettlement,
} from '../domain/platform-orders';
import { LedgerPostingService } from '../../core-ledger/application/ledger-posting.service';
import { TreasuryPostingService } from '../../finance/treasury/treasury-posting.service';
import { BusinessService } from '../../control/application/business.service';
import { tipoNegocioActivo } from '../../core-tax/application/perfil-fiscal';
import { admiteIvaDescontable } from '../../core-tax/domain/sale-tax';
import { fechaColombia } from '../../core-ledger/domain/fecha-contable';
import { assertSedeAccess } from '../../core-auth/domain/sede-access';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { cop, sumBy } from '../../finance/domain/money.util';

/**
 * Liquidación de las plataformas de domicilio (ítem 7.5): cuando Rappi, DiDi
 * Food o Uber Eats consignan, se cancela la cuenta por cobrar de los pedidos y
 * se reconocen la comisión, las retenciones y la diferencia de precio.
 *
 * Ecuación: consignado + comisión + IVA de la comisión + retenciones
 *           = bruto de los pedidos + ajuste de precio.
 *
 * Orden y garantías (Mongo standalone, sin transacciones):
 *   1. Se crea la liquidación (su id es el `sourceId` del asiento).
 *   2. Se RESERVAN los pedidos con un update condicional (sin liquidar,
 *      completados, de esta sede y plataforma). Si alguno ya no está libre, se
 *      suelta lo reservado y se rechaza: un pedido jamás se cobra dos veces.
 *   3. Asiento (idempotente por origen; si falla queda CONCILIAR como el resto
 *      del libro) y tesorería.
 * Anular es en tres pasos que se pueden reintentar: `voiding` → reversa del
 * asiento (si falla, NO se liberan los pedidos) → liberar → `void`.
 */
@Injectable()
export class PlatformSettlementsService {
  private readonly logger = new Logger(PlatformSettlementsService.name);

  constructor(
    @Inject(VENTA_REPOSITORY) private readonly ventas: VentaRepository,
    @Inject(LIQUIDACION_PLATAFORMA_REPOSITORY)
    private readonly liquidaciones: LiquidacionPlataformaRepository,
    private readonly ledgerPosting: LedgerPostingService,
    private readonly treasury: TreasuryPostingService,
    /** Responsabilidad de IVA de la sede: decide si el IVA de la comisión se descuenta. */
    private readonly sedes: SedesService,
    /** Control-plane: el giro del negocio cuando el token no lo trae. */
    private readonly businesses: BusinessService,
  ) {}

  async create(dto: CreatePlatformSettlementDto, user: JwtUser): Promise<LiquidacionPlataformaData> {
    assertSedeAccess(user, dto.sedeId);
    const ids = [...new Set(dto.saleIds)];
    const sedeId = dto.sedeId;

    // Los pedidos candidatos: de esta sede y plataforma, completados y libres.
    const libres = await this.ventas.listarLibresParaLiquidar(ids, sedeId, dto.platform);
    if (libres.length !== ids.length) {
      throw new BadRequestException(
        'Algún pedido no es de esta sede y plataforma, está anulado o ya fue liquidado',
      );
    }
    const gross = sumBy(libres, (s) => platformReceivable(s));
    const commission = cop(dto.commission);
    const commissionIva = cop(dto.commissionIva ?? 0);
    const retefuente = cop(dto.retefuente ?? 0);
    const reteIca = cop(dto.reteIca ?? 0);
    const reteIva = cop(dto.reteIva ?? 0);
    const ajustePrecio = cop(dto.ajustePrecio ?? 0);
    const received = cop(dto.received);
    const problema = validateSettlement({
      gross, received, commission, commissionIva, retefuente, reteIca, reteIva, ajustePrecio,
    });
    if (problema) throw new BadRequestException(problema);

    // Fecha: no futura, no anterior al pedido más reciente que se liquida (el
    // libro va en orden) y, si es de un mes anterior, se lleva a hoy (mismo
    // criterio que la reversa, `fechaDeReversa`).
    const hoy = fechaColombia();
    const pedida = dto.date ?? hoy;
    const fecha = fechaContablePedido(pedida, hoy);
    if ('error' in fecha) throw new BadRequestException('La fecha de la liquidación no puede ser futura');
    const ultimoPedido = libres
      .map((s) => s.platform?.accountingDate ?? fechaColombia(s.createdAt))
      .sort()
      .reverse()[0]!;
    if (pedida < ultimoPedido) {
      throw new BadRequestException(
        `La liquidación no puede ser anterior al pedido más reciente que cobra (${ultimoPedido})`,
      );
    }
    const date = fecha.fecha;

    // IVA de la comisión: descontable (2408) solo para el responsable de IVA;
    // para quien no lo es o causa INC es mayor valor del gasto (arts. 437 y 488 ET).
    const ivaDescontable =
      commissionIva > 0 &&
      admiteIvaDescontable(
        await this.perfilFiscal(dto.sedeId),
      );

    const settlement = await this.liquidaciones.crear({
      platform: dto.platform,
      sedeId,
      saleIds: ids,
      gross,
      received,
      commission,
      commissionIva,
      ivaDescontable,
      retefuente,
      reteIca,
      reteIva,
      ajustePrecio,
      date,
      note: dto.note?.trim() || undefined,
      createdByEmail: user.email,
    });

    // Reserva atómica de los pedidos. Si otra liquidación se adelantó con alguno,
    // modifiedCount queda corto: se suelta lo propio y se aborta antes del libro.
    const reservados = await this.ventas.reservarParaLiquidacion(ids, sedeId, dto.platform, settlement.id);
    if (reservados !== ids.length) {
      try {
        await this.liberar(settlement.id);
        await this.liquidaciones.eliminar(settlement.id);
      } catch {
        // No se pudo soltar: la liquidación queda en `voiding` para que anularla
        // termine el trabajo; borrarla dejaría pedidos apuntando a la nada.
        await this.liquidaciones.marcarAnulando(settlement.id);
        throw new InternalServerErrorException(
          'No se pudo completar la liquidación y quedaron pedidos reservados: anula la liquidación pendiente para liberarlos.',
        );
      }
      throw new ConflictException(
        'Algún pedido cambió mientras liquidabas (se liquidó o se anuló). Revisa la lista e intenta de nuevo.',
      );
    }

    // El asiento es best-effort e idempotente: si falla, `safePost` deja el
    // CONCILIAR en el log y el pendiente del libro (igual que el resto).
    await this.ledgerPosting.postPlatformSettlement({
      settlementId: settlement.id,
      platformLabel: PLATFORM_LABELS[dto.platform],
      date,
      sedeId: dto.sedeId,
      gross,
      received,
      commission,
      commissionIva,
      ivaDescontable,
      retefuente,
      reteIca,
      reteIva,
      ajustePrecio,
      userEmail: user.email,
    });
    // Lo consignado entra a la cuenta bancaria mapeada a transferencias.
    await this.treasury.post({
      sourceType: 'platform_settlement',
      sourceId: settlement.id,
      sedeId: dto.sedeId,
      method: 'transfer',
      direction: 'in',
      amount: received,
      date,
      concept: `Liquidación ${PLATFORM_LABELS[dto.platform]}`,
    });
    return settlement;
  }

  /**
   * Anula una liquidación (error de digitación, consignación que no llegó):
   * contra-asiento, saca el movimiento de tesorería y devuelve los pedidos a
   * «por cobrar». Reintentable: si un paso falla queda en `voiding` y los
   * pedidos NO se liberan hasta que la reversa del libro haya ocurrido.
   */
  async void(id: string, user: JwtUser): Promise<LiquidacionPlataformaData> {
    const existing = await this.getOrFail(id);
    assertSedeAccess(user, existing.sedeId);
    // Toma atómica: solo una anulación gana (o se reintenta una a medias).
    const tomada = await this.liquidaciones.tomarParaAnular(existing.id, user.email, new Date());
    if (!tomada) throw new BadRequestException('La liquidación ya está anulada');

    try {
      // Estricta: si el libro no se reversa, los pedidos siguen liquidados.
      await this.ledgerPosting.reversePlatformSettlement(tomada.id, user.email);
      await this.treasury.reverse('platform_settlement', tomada.id);
      await this.liberar(tomada.id);
    } catch (err) {
      this.logger.error(
        `CONCILIAR: la anulación de la liquidación ${tomada.id} quedó a medias: ${(err as Error).message}`,
      );
      throw new InternalServerErrorException(
        'No se pudo terminar de anular la liquidación (queda en proceso de anulación y los pedidos siguen liquidados). Reintenta.',
      );
    }
    const anulada = await this.liquidaciones.marcarAnulada(tomada.id);
    return anulada ?? tomada;
  }

  /** Suelta los pedidos reservados por una liquidación. */
  private async liberar(settlementId: string): Promise<void> {
    await this.ventas.liberarDeLiquidacion(settlementId);
  }

  /** Perfil fiscal de la sede: el giro de la empresa más la responsabilidad de IVA de la sede. */
  private async perfilFiscal(sedeId: string) {
    const tipoNegocio = await tipoNegocioActivo(this.businesses);
    const sede = await this.sedes.findOrFail(sedeId);
    return {
      tipoNegocio,
      responsabilidadFiscal: sede.responsabilidadFiscal,
      responsableIva: sede.responsableIva,
      responsableInc: sede.responsableInc,
      franquicia: sede.franquicia,
    };
  }

  async getOrFail(id: string): Promise<LiquidacionPlataformaData> {
    const doc = esIdValido(id) ? await this.liquidaciones.buscarPorId(id) : null;
    if (!doc) throw new NotFoundException('Liquidación no encontrada');
    return doc;
  }

  async list(q: { sedeId: string; platform?: PlatformCode }, user: JwtUser) {
    assertSedeAccess(user, q.sedeId);
    return this.liquidaciones.listar({ sedeId: q.sedeId, platform: q.platform });
  }
}
