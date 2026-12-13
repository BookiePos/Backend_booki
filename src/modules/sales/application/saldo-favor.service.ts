import { BadRequestException, ConflictException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ClaveDuplicadaError } from '../domain/repositories/errores';
import {
  SALDO_FAVOR_CLIENTE_REPOSITORY,
  SALDO_FAVOR_MOVIMIENTO_REPOSITORY,
  type SaldoFavorClienteRepository,
  type SaldoFavorMovimientoRepository,
} from '../domain/repositories/saldo-favor.repository';
import type { SaldoFavorMovimientoData, TipoMovimientoSaldoFavor } from '../domain/saldo-favor-registros';
import { esIdValido } from '../domain/id-valido';
import { LedgerService } from '../../core-ledger/application/ledger.service';
import { ACC } from '../../core-ledger/domain/ledger.constants';
import { fechaColombia } from '../../core-ledger/domain/fecha-contable';
import { cop, sumBy } from '../../finance/domain/money.util';

/** No alcanza el saldo a favor del cliente para lo que se quiere pagar. */
export const MENSAJE_SALDO_INSUFICIENTE = (saldo: number, monto: number) =>
  `El cliente tiene $${saldo} de saldo a favor y el pago con saldo a favor es de $${monto}.`;

export interface FilaSaldoFavor {
  customerId: string;
  customerName?: string;
  saldo: number;
  /** Σ abonos + reversos − consumos del auxiliar. */
  movimientos: number;
  /** saldo − movimientos: debe ser 0. Distinto de 0, un paso quedó a medias. */
  descuadre: number;
}

/**
 * Saldo a favor del cliente (PUC 2805, Fase 6C; hallazgo C1 del #125: hasta
 * ahora la 2805 solo se acreditaba).
 *
 * El diseño elegido es un registro por cliente (`saldo_favor_clientes`) más un
 * auxiliar inmutable (`saldo_favor_movimientos`), y no leer el saldo del
 * libro, por tres razones:
 * 1. El libro no lleva tercero: la 2805 es una sola cuenta para todos.
 * 2. Gastar el saldo tiene que ser ATÓMICO: dos cobros a la vez del mismo
 *    cliente leerían el mismo saldo del libro y gastarían dos veces. Aquí se
 *    descuenta con un `findOneAndUpdate` condicionado a `saldo ≥ monto`.
 * El saldo es ÚNICO POR EMPRESA (no por sede): el cliente gasta en cualquier
 * sede lo que le quedó a favor en otra, aunque cada asiento de la 2805 lleve
 * la sede donde se originó. Por eso el reporte no se filtra por sede y se le
 * niega a quien está limitado a unas sedes.
 *
 * 3. Cada paso es idempotente por su origen (índice único del auxiliar), y la
 *    suma del auxiliar contra el saldo y contra el mayor de la 2805 se ve en
 *    el reporte: lo que no cuadra no queda escondido.
 *
 * Orden de cada paso: primero el movimiento (reserva el origen, `aplicado:
 * false`) y después el saldo. El saldo se mueve y se MARCA en una sola
 * escritura sobre la fila del cliente: el `$inc` va con el id del movimiento
 * en `aplicados`, condicionado a que no esté ya. Esa escritura es la verdad:
 * o el peso se movió y quedó marcado, o no pasó nada. Luego el movimiento se
 * confirma (`aplicado: true`), que es solo la señal para que el barrido deje
 * de mirarlo.
 *
 * Un corte en cualquier punto es reintentable: si fue antes del saldo, el
 * barrido (`aplicarPendientes`) lo mueve; si fue después, el barrido ve la
 * marca, no lo mueve otra vez y solo confirma. La petición y el barrido a la
 * vez tampoco lo aplican dos veces. Las marcas ya confirmadas se podan
 * pasadas `PODA_MS`.
 */
@Injectable()
export class SaldoFavorService {
  private readonly logger = new Logger(SaldoFavorService.name);
  /** Antigüedad a partir de la cual el barrido aplica un movimiento sin efecto. */
  static readonly VARADO_MS = 10 * 60 * 1000;
  /**
   * Antigüedad a partir de la cual se poda la marca de un movimiento ya
   * confirmado. Muy por encima de lo que vive una petición: quien leyó el
   * movimiento sin confirmar ya no puede estar a medio aplicarlo.
   */
  static readonly PODA_MS = 24 * 60 * 60 * 1000;

  constructor(
    @Inject(SALDO_FAVOR_CLIENTE_REPOSITORY)
    private readonly saldos: SaldoFavorClienteRepository,
    @Inject(SALDO_FAVOR_MOVIMIENTO_REPOSITORY)
    private readonly movimientos: SaldoFavorMovimientoRepository,
    @Optional() private readonly ledger?: LedgerService,
  ) {}

  async saldoDe(customerId: string): Promise<number> {
    if (!esIdValido(customerId)) return 0;
    const fila = await this.saldos.buscarPorCliente(customerId);
    return fila?.saldo ?? 0;
  }

  /**
   * Abona al cliente lo que la 2805 le acreditó (devolución, rebaja o
   * descuento «a favor»). Sin cliente queda en el auxiliar sin tercero: se ve
   * en el reporte, pero nadie lo puede gastar. Idempotente por origen. Si el
   * saldo no se puede actualizar, el movimiento se retira y el error sube.
   */
  async abonar(o: {
    customerId?: string | { toString(): string } | null;
    customerName?: string;
    amount: number;
    sourceType: string;
    sourceId: string;
    sedeId?: string;
    memo?: string;
  }): Promise<void> {
    const amount = cop(o.amount);
    if (amount <= 0) return;
    const customerId = o.customerId ? String(o.customerId) : null;
    const nuevo =
      (await this.reservar('abono', { ...o, amount, customerId })) ??
      (await this.pendiente('abono', o.sourceType, o.sourceId));
    if (!nuevo || !customerId) return;
    try {
      await this.aplicar(nuevo, o.customerName);
    } catch (err) {
      await this.soltar(nuevo);
      throw err;
    }
  }

  /**
   * Gasta saldo al cobrar una venta con `saldo_favor`. Atómico: si no alcanza,
   * 409 y no se toca nada. Idempotente por venta.
   */
  async consumir(o: { customerId: string; amount: number; saleId: string; sedeId?: string; memo?: string }): Promise<void> {
    const amount = cop(o.amount);
    if (amount <= 0) return;
    if (!esIdValido(o.customerId)) throw new BadRequestException('Cliente inválido para el saldo a favor.');
    const customerId = o.customerId;
    const nuevo =
      (await this.reservar('consumo', {
        customerId,
        amount,
        sourceType: 'sale',
        sourceId: o.saleId,
        sedeId: o.sedeId,
        memo: o.memo,
      })) ?? (await this.pendiente('consumo', 'sale', o.saleId));
    if (!nuevo) return;
    let hecho: boolean;
    try {
      hecho = await this.aplicar(nuevo);
    } catch (err) {
      await this.soltar(nuevo);
      throw err;
    }
    if (!hecho) {
      await this.soltar(nuevo);
      throw new ConflictException(MENSAJE_SALDO_INSUFICIENTE(await this.saldoDe(o.customerId), amount));
    }
  }

  /** Devuelve al cliente lo que gastó una venta que se anula. Idempotente; nunca lanza. */
  async revertirConsumo(saleId: string): Promise<void> {
    let nuevo: SaldoFavorMovimientoData | null = null;
    try {
      const consumo = await this.movimientos.buscarPorOrigen('sale', saleId, 'consumo');
      if (!consumo?.customerId) return;
      nuevo =
        (await this.reservar('reverso', {
          customerId: consumo.customerId,
          amount: consumo.amount,
          sourceType: 'sale',
          sourceId: saleId,
          sedeId: consumo.sedeId,
          memo: 'Anulación de la venta',
        })) ?? (await this.pendiente('reverso', 'sale', saleId));
      if (!nuevo) return;
      await this.aplicar(nuevo);
    } catch (err) {
      // Sin el saldo, el reverso no queda en el auxiliar: un reintento lo vuelve a intentar.
      if (nuevo) await this.soltar(nuevo);
      this.logger.error(
        `CONCILIAR: la venta ${saleId} se anuló pero el saldo a favor no volvió al cliente: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Aplica al saldo un movimiento reservado. El saldo se mueve y se marca en
   * UNA escritura (`$inc` + id en `aplicados`, condicionada a que el id no
   * esté): repetirla no mueve nada. Después confirma el movimiento.
   * Devuelve `false` solo si un consumo no alcanza. Si la escritura del saldo
   * falla, lanza y no deja nada marcado; si lo que falla es la confirmación,
   * el saldo ya está bien y el barrido la repite.
   */
  private async aplicar(m: SaldoFavorMovimientoData, customerName?: string): Promise<boolean> {
    if (!m.customerId) return true;
    if (m.tipo === 'consumo') {
      const hecho = await this.saldos.descontar(m.customerId, m.id, m.amount);
      // No entró: o no alcanza, o ya estaba aplicado (reintento tras un corte).
      if (!hecho && !(await this.marcado(m))) return false;
    } else {
      try {
        await this.saldos.sumar(m.customerId, m.id, m.amount, customerName);
      } catch (err) {
        // La fila existe y ya tiene la marca: el upsert choca con el índice
        // único del cliente. Es un reintento de algo ya aplicado. También
        // chocan dos primeros abonos a la vez del mismo cliente: se repite.
        if (!(err instanceof ClaveDuplicadaError)) throw err;
        if (!(await this.marcado(m))) await this.saldos.sumar(m.customerId, m.id, m.amount);
      }
    }
    await this.confirmar(m);
    return true;
  }

  /**
   * El movimiento de un origen que ya estaba reservado pero sigue sin
   * confirmar (un corte lo dejó a medias): el reintento de la misma operación
   * lo termina en vez de esperar al barrido. Aplicarlo es idempotente.
   */
  private async pendiente(
    tipo: TipoMovimientoSaldoFavor,
    sourceType: string,
    sourceId: string,
  ): Promise<SaldoFavorMovimientoData | null> {
    const m = await this.movimientos.buscarPorOrigen(sourceType, sourceId, tipo);
    return m && m.aplicado === false && m.customerId ? m : null;
  }

  /** Si el saldo del cliente ya lleva el efecto de este movimiento. */
  private async marcado(m: SaldoFavorMovimientoData): Promise<boolean> {
    return m.customerId ? this.saldos.estaMarcado(m.customerId, m.id) : false;
  }

  /**
   * Señal para el barrido: el saldo ya lleva este movimiento. Nunca lanza: el
   * peso ya se movió, y si la confirmación no entra el barrido la repite.
   */
  private async confirmar(m: SaldoFavorMovimientoData): Promise<void> {
    await this.movimientos
      .confirmar(m.id)
      .catch((err: unknown) =>
        this.logger.warn(`Movimiento de saldo a favor ${m.id} aplicado sin confirmar: ${(err as Error).message}`),
      );
  }

  /**
   * Barrido de varadas (lo llama `DevolucionesVaradasBarrido` dentro del
   * `TenantContext` de cada empresa): aplica los movimientos que quedaron
   * reservados sin efecto (un corte entre el auxiliar y el saldo) hace más de
   * `VARADO_MS`. Un consumo que ya no alcanza no se aplica: queda para
   * conciliar y cuenta como fallido.
   */
  async aplicarPendientes(): Promise<{ aplicados: number; fallidos: number }> {
    const limite = new Date(Date.now() - SaldoFavorService.VARADO_MS);
    const pendientes = await this.movimientos.listarSinAplicar(limite, 200);
    const r = { aplicados: 0, fallidos: 0 };
    for (const m of pendientes) {
      try {
        if (await this.aplicar(m)) r.aplicados += 1;
        else if (m.tipo === 'consumo') {
          r.fallidos += 1;
          this.logger.error(`CONCILIAR: el consumo de saldo a favor ${m.id} (venta ${m.sourceId}) ya no alcanza.`);
        }
      } catch (err) {
        r.fallidos += 1;
        this.logger.warn(`Movimiento de saldo a favor ${m.id} sin aplicar: ${(err as Error).message}`);
      }
    }
    await this.podarMarcas().catch((err: unknown) =>
      this.logger.warn(`No se podaron las marcas del saldo a favor: ${(err as Error).message}`),
    );
    return r;
  }

  /**
   * Quita de `aplicados` las marcas de movimientos ya confirmados hace más de
   * `PODA_MS`, para que la fila del cliente no crezca sin fin. Una marca sin
   * confirmar nunca se poda: es lo que impide aplicar dos veces.
   */
  private async podarMarcas(): Promise<void> {
    const limite = new Date(Date.now() - SaldoFavorService.PODA_MS);
    const filas = await this.saldos.listarConMarcas(200);
    for (const fila of filas) {
      const viejos = await this.movimientos.listarConfirmadosAntesDe(fila.aplicados ?? [], limite);
      if (viejos.length === 0) continue;
      await this.saldos.quitarMarcas(fila.id, viejos.map((v) => v.id));
    }
  }

  /**
   * Reporte de la 2805 por tercero: saldo de cada cliente, lo que dice su
   * auxiliar, lo abonado sin tercero y el mayor de la 2805 del libro, para
   * conciliar.
   */
  async reporte(): Promise<{
    filas: FilaSaldoFavor[];
    totalClientes: number;
    sinTercero: number;
    libro2805?: number;
    diferenciaLibro?: number;
  }> {
    const [saldos, agregados] = await Promise.all([this.saldos.listar(), this.movimientos.netoPorCliente()]);
    const neto = new Map(agregados.map((a) => [a.customerId ?? '', a.neto]));
    const ids = new Set([...saldos.map((s) => String(s.customerId)), ...[...neto.keys()].filter(Boolean)]);
    const porId = new Map(saldos.map((s) => [String(s.customerId), s]));
    const filas: FilaSaldoFavor[] = [...ids].map((id) => {
      const s = porId.get(id);
      const movimientos = cop(neto.get(id) ?? 0);
      const saldo = s?.saldo ?? 0;
      return { customerId: id, customerName: s?.customerName, saldo, movimientos, descuadre: saldo - movimientos };
    });
    const totalClientes = sumBy(filas, (f) => f.saldo);
    const sinTercero = cop(neto.get('') ?? 0);
    let libro2805: number | undefined;
    if (this.ledger) {
      const tb = await this.ledger.trialBalance({ to: fechaColombia() });
      const fila = tb.rows.find((r) => r.code === ACC.ANTICIPOS_CLIENTES);
      // Pasivo: el saldo a favor de los clientes es lo acreditado menos lo debitado.
      libro2805 = fila ? cop(fila.credit - fila.debit) : 0;
    }
    return {
      filas: filas.filter((f) => f.saldo !== 0 || f.descuadre !== 0),
      totalClientes,
      sinTercero,
      libro2805,
      diferenciaLibro: libro2805 === undefined ? undefined : libro2805 - totalClientes - sinTercero,
    };
  }

  /** Reserva el origen en el auxiliar. `null` si ya estaba (reintento). */
  private async reservar(
    tipo: TipoMovimientoSaldoFavor,
    o: {
      customerId: string | null;
      amount: number;
      sourceType: string;
      sourceId: string;
      sedeId?: string;
      memo?: string;
    },
  ): Promise<SaldoFavorMovimientoData | null> {
    return this.movimientos.reservar({
      customerId: o.customerId,
      tipo,
      amount: o.amount,
      sourceType: o.sourceType,
      sourceId: o.sourceId,
      sedeId: o.sedeId,
      fecha: fechaColombia(),
      memo: o.memo,
      // Sin tercero no hay saldo que mover: nace aplicado.
      aplicado: !o.customerId,
    });
  }

  /**
   * Retira un movimiento que no se pudo aplicar. Si el saldo alcanzó a
   * moverse (la escritura entró pero su respuesta se perdió), primero lo
   * deshace en una sola escritura condicionada a la marca. Si no se puede
   * comprobar, el movimiento NO se retira: queda para el barrido y a la vista.
   */
  private async soltar(m: SaldoFavorMovimientoData): Promise<void> {
    try {
      if (m.customerId) {
        await this.saldos.deshacer(m.customerId, m.id, m.tipo === 'consumo' ? m.amount : -m.amount);
      }
      await this.movimientos.eliminar(m.id);
    } catch (err) {
      this.logger.error(`CONCILIAR: no se pudo retirar el movimiento ${m.id}: ${(err as Error).message}`);
    }
  }
}
