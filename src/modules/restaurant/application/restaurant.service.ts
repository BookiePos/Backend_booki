import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  MESA_REPOSITORY,
  type MesaRepository,
} from '../domain/repositories/mesa.repository';
import {
  COMANDA_REPOSITORY,
  type ComandaRepository,
} from '../domain/repositories/comanda.repository';
import type {
  ComandaData,
  MesaData,
  NuevoItemComanda,
} from '../domain/restaurante';
import {
  CONTADOR_REPOSITORY,
  type ContadorRepository,
} from '../../sales/domain/repositories/contador.repository';
import { OrdersService } from '../../sales/application/orders.service';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import {
  allowedSedeIds,
  assertSedeAccess,
} from '../../core-auth/domain/sede-access';
import {
  DEFAULT_INC_RATE,
  DEFAULT_TIP_RATE,
} from '../domain/restaurant.constants';
import { ParamsService } from '../../core-params/application/params.service';
import { TaxService } from '../../core-tax/application/tax.service';
import { nombreDeMesa } from '../domain/nombre-mesa';
import { totalesDeComanda } from '../domain/totales-comanda';
import {
  AddItemsDto,
  CancelOrderDto,
  CreateTableDto,
  OpenOrderDto,
  SetTipDto,
  UpdateTableDto,
} from './dto/restaurant.dto';


@Injectable()
export class RestaurantService {
  private readonly logger = new Logger(RestaurantService.name);

  constructor(
    @Inject(MESA_REPOSITORY)
    private readonly tables: MesaRepository,
    @Inject(COMANDA_REPOSITORY)
    private readonly orders: ComandaRepository,
    @Inject(CONTADOR_REPOSITORY)
    private readonly contadores: ContadorRepository,
    private readonly params: ParamsService,
    private readonly tax: TaxService,
    private readonly posOrders: OrdersService,
  ) {}

  /**
   * Resuelve las tarifas de INC y propina desde los motores centrales
   * (core-tax `INC_8` y core-params `propina.sugerida`). Si por cualquier razón
   * no se pueden resolver (aún no sembradas, error de BD, etc.) cae a los
   * defaults del módulo para NO romper el flujo de apertura de comanda.
   */
  private async resolveRates(): Promise<{ incRate: number; tipRate: number }> {
    let incRate = DEFAULT_INC_RATE;
    let tipRate = DEFAULT_TIP_RATE;
    try {
      const inc = await this.tax.resolveRate('INC_8');
      if (typeof inc.rate === 'number') incRate = inc.rate;
    } catch (err) {
      // fallback al default del módulo, pero visible: la tarifa parametrizada no
      // se pudo resolver (sin sembrar, error de BD, etc.).
      this.logger.warn(
        `No se pudo resolver la tarifa INC_8 parametrizada; se usa el default ${DEFAULT_INC_RATE}. ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    try {
      const tip = await this.params.resolve('propina.sugerida');
      if (typeof tip.value === 'number') tipRate = tip.value;
    } catch (err) {
      // fallback al default del módulo, pero visible.
      this.logger.warn(
        `No se pudo resolver la propina sugerida parametrizada; se usa el default ${DEFAULT_TIP_RATE}. ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    return { incRate, tipRate };
  }

  // ── Mesas ──────────────────────────────────────────────────────────────────

  async listTables(user: JwtUser, sedeId?: string): Promise<MesaData[]> {
    return this.tables.listar(this.resolveScope(user, sedeId));
  }

  async createTable(dto: CreateTableDto, user: JwtUser): Promise<MesaData> {
    assertSedeAccess(user, dto.sedeId);
    return this.tables.crear({
      sedeId: dto.sedeId,
      name: dto.name,
      zone: dto.zone?.trim() || 'Principal',
      seats: dto.seats ?? 4,
      status: 'free',
    });
  }

  async updateTable(
    id: string,
    dto: UpdateTableDto,
    user: JwtUser,
  ): Promise<MesaData> {
    await this.tableOrFail(id, user);
    const table = await this.tables.actualizar(id, {
      name: dto.name,
      zone: dto.zone,
      seats: dto.seats,
      active: dto.active,
    });
    if (!table) throw new NotFoundException('Mesa no encontrada');
    return table;
  }

  async deleteTable(id: string, user: JwtUser): Promise<void> {
    const table = await this.tableOrFail(id, user);
    if (table.status !== 'free' || table.currentOrderId) {
      throw new BadRequestException('No se elimina una mesa ocupada');
    }
    await this.tables.eliminar(id);
  }

  // ── Comandas ────────────────────────────────────────────────────────────────

  async listOrders(
    user: JwtUser,
    query: { sedeId?: string; status?: string },
  ): Promise<ComandaData[]> {
    const list = await this.orders.listar({
      sedeIds: this.resolveScope(user, query.sedeId),
      estado: query.status,
    });
    return Promise.all(list.map((o) => this.reconcileFromPos(o)));
  }

  async getOrder(id: string, user: JwtUser): Promise<ComandaData> {
    const order = await this.orders.buscarPorId(id);
    if (!order) throw new NotFoundException('Comanda no encontrada');
    assertSedeAccess(user, order.sedeId);
    return this.reconcileFromPos(order);
  }

  /** Abre una comanda en una mesa libre y la marca ocupada. */
  async openOrder(dto: OpenOrderDto, user: JwtUser): Promise<ComandaData> {
    const table = await this.tableOrFail(dto.tableId, user);
    if (!table.active) throw new BadRequestException('La mesa está inactiva');
    if (table.status !== 'free' || table.currentOrderId) {
      throw new BadRequestException('La mesa ya tiene una comanda abierta');
    }
    const { incRate, tipRate } = await this.resolveRates();
    const order = await this.orders.crear({
      number: await this.nextNumber(),
      sedeId: table.sedeId,
      tableId: table.id,
      tableName: table.name,
      zone: table.zone,
      guests: dto.guests ?? 1,
      status: 'open',
      subtotal: 0,
      incRate,
      incAmount: 0,
      tipRate,
      tipAccepted: true,
      tipAmount: 0,
      total: 0,
      waiterEmail: user.email,
    });
    await this.tables.ocupar(table.id, order.id);
    return order;
  }

  async addItems(
    id: string,
    dto: AddItemsDto,
    user: JwtUser,
  ): Promise<ComandaData> {
    const order = await this.getOrder(id, user);
    this.assertEditable(order);
    const nuevos: NuevoItemComanda[] = dto.items.map((it) => ({
      productId: it.productId,
      name: it.name,
      qty: it.qty,
      unitPrice: it.unitPrice,
      note: it.note,
      station: it.station,
      sentToKitchen: false,
    }));
    const actualizada = await this.orders.agregarItems(
      id,
      nuevos,
      this.totales(order, [...order.items, ...nuevos]),
    );
    if (!actualizada) throw new NotFoundException('Comanda no encontrada');
    return actualizada;
  }

  async removeItem(
    id: string,
    itemId: string,
    user: JwtUser,
  ): Promise<ComandaData> {
    const order = await this.getOrder(id, user);
    this.assertEditable(order);
    // Los ítems son subdocumentos con _id propio.
    const idx = order.items.findIndex((i) => i._id === itemId);
    if (idx === -1) {
      throw new NotFoundException('Ítem no encontrado en la comanda');
    }
    if (order.items[idx]!.sentToKitchen) {
      throw new BadRequestException(
        'No se elimina un ítem ya enviado a cocina; anúlalo con autorización',
      );
    }
    const restantes = order.items.filter((_, i) => i !== idx);
    const actualizada = await this.orders.quitarItem(
      id,
      itemId,
      this.totales(order, restantes),
    );
    if (!actualizada) throw new NotFoundException('Comanda no encontrada');
    return actualizada;
  }

  /** Envía a cocina: marca los ítems pendientes e imprime comanda (estado). */
  async sendToKitchen(id: string, user: JwtUser): Promise<ComandaData> {
    const order = await this.getOrder(id, user);
    if (order.status === 'closed' || order.status === 'cancelled') {
      throw new BadRequestException('La comanda ya está cerrada');
    }
    const pending = order.items.filter((i) => !i.sentToKitchen);
    if (pending.length === 0) {
      throw new BadRequestException('No hay ítems nuevos por enviar a cocina');
    }
    return this.guardada(await this.orders.enviarACocina(id, new Date()));
  }

  /** El cliente pide la cuenta. */
  async requestBill(id: string, user: JwtUser): Promise<ComandaData> {
    const order = await this.getOrder(id, user);
    if (order.items.length === 0) {
      throw new BadRequestException('La comanda no tiene ítems');
    }
    if (order.status === 'closed' || order.status === 'cancelled') {
      throw new BadRequestException('La comanda ya está cerrada');
    }
    const actualizada = await this.orders.actualizar(id, {
      status: 'billed',
      billedAt: new Date(),
    });
    await this.tables.cambiarEstado(order.tableId, 'bill_requested');
    return this.guardada(actualizada);
  }

  /** Ajusta la propina: rechazarla (accepted=false) la deja en 0. */
  async setTip(
    id: string,
    dto: SetTipDto,
    user: JwtUser,
  ): Promise<ComandaData> {
    const order = await this.getOrder(id, user);
    this.assertNotClosed(order);
    const tipRate = dto.rate ?? order.tipRate;
    const tipAccepted = dto.accepted ?? order.tipAccepted;
    return this.guardada(
      await this.orders.actualizar(id, {
        tipRate: dto.rate,
        tipAccepted: dto.accepted,
        totales: this.totales({ ...order, tipRate, tipAccepted }),
      }),
    );
  }

  /**
   * Cierra la comanda (pagada) y libera la mesa.
   *
   * ADVERTENCIA (impacto contable/inventario): a diferencia del cobro del POS
   * (`orders.checkout`, sales module), este cierre NO genera una venta (Sale),
   * NO descuenta inventario y NO registra el efectivo en la caja de la sede.
   * Solo marca la comanda como 'closed', recalcula totales (INC + propina) y
   * libera la mesa. El módulo de restaurante gestiona mesas/comandas; el cobro
   * real (venta, stock, caja, ledger) se espera a través del POS. Cablear aquí
   * la generación de la venta requeriría inyectar SalesService/CatalogService,
   * resolver ítems de texto libre a productos vendibles del catálogo, exigir una
   * caja abierta y una guarda de concurrencia — y arriesga DOBLE CONTEO si la
   * comanda además se cobra por el POS. Decisión de negocio pendiente del dueño.
   */
  async closeOrder(id: string, user: JwtUser): Promise<ComandaData> {
    const order = await this.getOrder(id, user);
    if (order.status === 'closed' || order.status === 'cancelled') {
      throw new BadRequestException('La comanda ya está cerrada');
    }
    if (order.items.length === 0) {
      throw new BadRequestException('No se cierra una comanda vacía');
    }
    const cerrada = await this.orders.actualizar(id, {
      totales: this.totales(order),
      status: 'closed',
      closedAt: new Date(),
    });
    await this.freeTable(order);
    return this.guardada(cerrada);
  }

  /**
   * Envía la comanda a caja: crea una CUENTA del POS con sus ítems para que el
   * cajero la cobre (venta + inventario + caja + ledger). Exige que todos los
   * ítems sean productos del catálogo. Idempotente: si ya fue enviada, devuelve
   * la comanda sin duplicar la cuenta.
   */
  async sendToCaja(id: string, user: JwtUser): Promise<ComandaData> {
    const order = await this.getOrder(id, user); // reconcilia de paso
    if (order.status === 'closed' || order.status === 'cancelled') {
      throw new BadRequestException('La comanda ya está cerrada');
    }
    if (order.items.length === 0) {
      throw new BadRequestException('No se envía a caja una comanda vacía');
    }
    // Idempotencia: ya enviada, con cuenta POS abierta pendiente de cobro.
    if (order.posOrderId) return order;

    // Regla de negocio: solo productos del catálogo (para precio/impuesto/stock).
    const sinProducto = order.items.filter((i) => !i.productId);
    if (sinProducto.length > 0) {
      const nombres = sinProducto.map((i) => i.name).join(', ');
      throw new BadRequestException(
        `Estos ítems no son productos del catálogo y no se pueden cobrar en caja: ${nombres}. ` +
          'Reemplázalos por productos del menú antes de enviar a caja.',
      );
    }

    const totales = this.totales(order);
    const note =
      `Restaurante · ${nombreDeMesa(order.tableName)} · Comanda ${order.number}` +
      (totales.tipAmount > 0 ? ` · Propina sugerida $${totales.tipAmount}` : '');
    const posOrder = await this.posOrders.open(
      {
        sedeId: order.sedeId,
        label: nombreDeMesa(order.tableName),
        note,
        lines: order.items.map((i) => ({
          productId: i.productId!,
          qty: i.qty,
        })),
      },
      user,
      order.id,
    );

    const enviada = await this.orders.actualizar(id, {
      totales,
      posOrderId: posOrder._id,
      status: 'billed',
    });
    await this.tables.cambiarEstado(order.tableId, 'bill_requested');
    return this.guardada(enviada);
  }

  /**
   * Reconcilia una comanda enviada a caja con su cuenta POS: si la cuenta se
   * cobró (closed) cierra la comanda y libera la mesa; si se anuló (void)
   * reabre la comanda para poder reenviarla. Best-effort: si la cuenta no
   * existe o falla la consulta, la comanda queda como está.
   */
  private async reconcileFromPos(order: ComandaData): Promise<ComandaData> {
    if (!order.posOrderId || order.status !== 'billed') return order;
    let pos: Awaited<ReturnType<OrdersService['getOrFail']>>;
    try {
      pos = await this.posOrders.getOrFail(order.posOrderId);
    } catch {
      return order;
    }
    if (pos.status === 'closed') {
      const cerrada = await this.orders.actualizar(order.id, {
        status: 'closed',
        closedAt: pos.closedAt ?? new Date(),
      });
      await this.freeTable(order);
      return cerrada ?? order;
    }
    if (pos.status === 'void') {
      const reabierta = await this.orders.actualizar(order.id, {
        status: 'open',
        posOrderId: null,
      });
      return reabierta ?? order;
    }
    return order;
  }

  async cancelOrder(
    id: string,
    dto: CancelOrderDto,
    user: JwtUser,
  ): Promise<ComandaData> {
    const order = await this.getOrder(id, user);
    if (order.status === 'closed') {
      throw new BadRequestException('No se anula una comanda ya cerrada');
    }
    const anulada = await this.orders.actualizar(id, {
      status: 'cancelled',
      cancelReason: dto.reason,
      closedAt: new Date(),
    });
    await this.freeTable(order);
    return this.guardada(anulada);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────────

  /** Precuenta: el INC va incluido en la carta, como lo cobra el POS. */
  private totales(
    order: Pick<ComandaData, 'items' | 'incRate' | 'tipRate' | 'tipAccepted'>,
    items: { unitPrice: number; qty: number }[] = order.items,
  ) {
    return totalesDeComanda(items, order.incRate, order.tipRate, order.tipAccepted);
  }

  /** La comanda tras escribirla: si desapareció a mitad de camino, es un 404. */
  private guardada(order: ComandaData | null): ComandaData {
    if (!order) throw new NotFoundException('Comanda no encontrada');
    return order;
  }

  private assertEditable(order: ComandaData): void {
    if (order.status === 'closed' || order.status === 'cancelled') {
      throw new BadRequestException('La comanda ya está cerrada');
    }
    if (order.posOrderId) {
      throw new BadRequestException(
        'La comanda ya fue enviada a caja; anula el cobro en el POS para editarla',
      );
    }
  }

  private assertNotClosed(order: ComandaData): void {
    if (order.status === 'closed' || order.status === 'cancelled') {
      throw new BadRequestException('La comanda ya está cerrada');
    }
  }

  private async freeTable(order: ComandaData): Promise<void> {
    await this.tables.liberar(order.tableId);
  }

  /**
   * Consecutivo de comanda vía $inc atómico (no requiere transacciones). Usa la
   * colección de contadores compartida con la clave `restaurant_order`,
   * evitando el reuso de números al borrar docs o bajo concurrencia (unique).
   */
  private async nextNumber(): Promise<string> {
    const seq = await this.contadores.siguiente('restaurant_order');
    return `CMD-${String(seq).padStart(6, '0')}`;
  }

  private async tableOrFail(id: string, user: JwtUser): Promise<MesaData> {
    const table = await this.tables.buscarPorId(id);
    if (!table) throw new NotFoundException('Mesa no encontrada');
    assertSedeAccess(user, table.sedeId);
    return table;
  }

  private resolveScope(
    user: JwtUser,
    sedeId?: string,
  ): readonly string[] | null {
    if (sedeId) {
      assertSedeAccess(user, sedeId);
      return [sedeId];
    }
    return allowedSedeIds(user);
  }
}
