import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { NotaSinReferenciaData } from '../domain/nota-sin-referencia';
import { ClaveDuplicadaError } from '../domain/repositories/errores';
import {
  NOTA_SIN_REFERENCIA_REPOSITORY,
  type CambiosNotaSinReferencia,
  type NotaSinReferenciaRepository,
} from '../domain/repositories/nota-sin-referencia.repository';
import {
  FinanceReceivable,
  FinanceReceivableDocument,
} from '../../finance/infrastructure/schemas/finance-receivable.schema';
import { CreateNotaSinReferenciaDto } from './dto/create-sale-rebate.dto';
import { NotaFiscalVentaService } from './nota-fiscal-venta.service';
import { SaldoFavorService } from './saldo-favor.service';
import { CajaService } from '../../caja/application/caja.service';
import { CustomersService } from '../../customers/application/customers.service';
import { LedgerPostingService } from '../../core-ledger/application/ledger-posting.service';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { assertSedeAccess } from '../../core-auth/domain/sede-access';
import { fechaColombia } from '../../core-ledger/domain/fecha-contable';
import { origenNotaSinReferencia } from '../domain/documento-fiscal';
import { clampNonNegative, cop } from '../../finance/domain/money.util';
import type { NotaSinReferenciaEmitida } from './emision-documento-fiscal.puerto';

/** Llave del abono a la cartera en `ajustes.returnId` de la CxC. */
const llaveCartera = (id: string) => `sin_referencia:${id}`;

/**
 * Descuento posterior SIN referencia (Fase 6C): la nota crédito 22 de la FEV
 * que cubre las facturas de un cliente en un periodo, con su salida de plata
 * y su asiento.
 *
 * Mismo orden que la devolución: el registro (con la llave) antes de nada;
 * luego la cartera viva del cliente y la nota, que FALLA CERRADO (sin
 * facturas, por encima del tope, sin PIN): si la nota falla se deshace el
 * abono y se retira el registro. Después la caja y el asiento, cada uno con
 * su marca para que el reintento con la misma llave (o el barrido de
 * varadas) complete solo lo que falte.
 *
 * Cartera viva: como en la devolución de un fiado, lo que el cliente todavía
 * debe se abona primero (Cr 1305 y `finance_receivables`); solo el excedente
 * va por el medio elegido.
 *
 * Asiento (`nota_sin_referencia`): Db 4175 por la base, 2408/2495 por el
 * impuesto que reparte la nota; Cr 1305 por el abono y caja, bancos o 2805
 * por el resto.
 */
@Injectable()
export class NotasSinReferenciaService {
  private readonly logger = new Logger(NotasSinReferenciaService.name);
  static readonly TURNO_MS = 5 * 60 * 1000;
  /** Antigüedad a partir de la cual el barrido toma una operación varada. */
  static readonly VARADA_MS = 10 * 60 * 1000;

  constructor(
    @Inject(NOTA_SIN_REFERENCIA_REPOSITORY)
    private readonly model: NotaSinReferenciaRepository,
    private readonly customers: CustomersService,
    private readonly notas: NotaFiscalVentaService,
    private readonly caja: CajaService,
    private readonly ledgerPosting: LedgerPostingService,
    @Optional()
    @InjectModel(FinanceReceivable.name)
    private readonly receivables?: Model<FinanceReceivableDocument>,
    /** Saldo a favor por cliente (Fase 6C). */
    @Optional()
    private readonly saldoFavor?: SaldoFavorService,
  ) {}

  async list(sedeId: string, user: JwtUser): Promise<NotaSinReferenciaData[]> {
    assertSedeAccess(user, sedeId);
    return this.model.listarDeSede(sedeId, 200);
  }

  async create(dto: CreateNotaSinReferenciaDto, user: JwtUser): Promise<NotaSinReferenciaData> {
    assertSedeAccess(user, dto.sedeId);
    const llave = dto.idempotencyKey.trim();
    const previa = await this.model.buscarPorLlave(llave);
    if (previa) return this.reanudar(previa, dto, user);

    const cliente = await this.customers.getOrFail(dto.customerId);
    const docNumber = cliente.docNumber?.trim();
    if (!docNumber) throw new BadRequestException('El cliente no tiene documento de identificación.');

    let registro: NotaSinReferenciaData;
    try {
      registro = await this.model.crear({
        sedeId: dto.sedeId,
        customerId: String(cliente._id),
        customerName: cliente.name,
        docNumber,
        concepto: dto.concepto,
        desde: dto.desde,
        hasta: dto.hasta,
        amount: cop(dto.amount),
        refundMethod: dto.refundMethod,
        reason: dto.reason.trim(),
        idempotencyKey: llave,
        estado: 'en_curso',
        procesandoHasta: new Date(Date.now() + NotasSinReferenciaService.TURNO_MS),
        userId: user.userId,
        userEmail: user.email,
      });
    } catch (err) {
      if (err instanceof ClaveDuplicadaError) {
        const ganadora = await this.model.buscarPorLlave(llave);
        if (ganadora) return this.reanudar(ganadora, dto, user);
      }
      throw err;
    }

    let abono = 0;
    let nota: NotaSinReferenciaEmitida;
    try {
      abono = await this.abonarCartera(registro, user);
      nota = await this.emitirNota(registro, user);
    } catch (err) {
      // Sin nota no se mueve nada: se deshace el abono y se retira el registro.
      if (abono > 0) await this.revertirCartera(registro);
      await this.model.eliminar(registro.id);
      throw err;
    }
    await this.guardar(registro, { abonoCartera: abono, carteraHecha: true });
    return this.terminar(registro, nota, user, 'caja');
  }

  private async emitirNota(registro: NotaSinReferenciaData, user: JwtUser): Promise<NotaSinReferenciaEmitida> {
    const nota = await this.notas.emitirSinReferencia(
      {
        origen: origenNotaSinReferencia(registro.id),
        sedeId: registro.sedeId.toString(),
        docNumber: registro.docNumber,
        concepto: registro.concepto,
        motivo: `${registro.reason} (${registro.desde} a ${registro.hasta})`,
        desde: registro.desde,
        hasta: registro.hasta,
        monto: registro.amount,
      },
      user,
    );
    if (cop(nota.total) !== registro.amount || nota.iva + nota.inc > nota.total) {
      // La nota y la operación tienen que decir lo mismo: si no, no se sigue.
      throw new ConflictException('La nota emitida no corresponde al descuento pedido. Revísalo con soporte.');
    }
    return nota;
  }

  /**
   * Abona la cartera viva del cliente (sus CxC abiertas, de la más vieja a
   * la más nueva) hasta el monto de la nota. Update condicionado a lo leído,
   * como el abono de la devolución; idempotente por operación. Devuelve lo
   * que bajó la cartera.
   */
  private async abonarCartera(registro: NotaSinReferenciaData, user: JwtUser): Promise<number> {
    if (!this.receivables) return 0;
    const llave = llaveCartera(registro.id);
    const ya = await this.receivables.find({ customerId: registro.customerId, 'ajustes.returnId': llave } as never).exec();
    if (ya.length > 0) {
      return ya.reduce(
        (t, c) => t + (c.ajustes ?? []).filter((a) => a.returnId === llave).reduce((s, a) => s + a.amount, 0),
        0,
      );
    }
    let falta = registro.amount;
    let abonado = 0;
    const abiertas = await this.receivables
      .find({ customerId: registro.customerId, status: { $in: ['open', 'partial'] } } as never)
      .sort({ dueDate: 1, issueDate: 1 })
      .exec();
    for (const cxc of abiertas) {
      if (falta <= 0) break;
      const abono = Math.min(falta, clampNonNegative(cxc.amount - cxc.paidAmount));
      if (abono <= 0) continue;
      const nuevo = cxc.amount - abono;
      const status = cxc.paidAmount >= nuevo ? 'paid' : cxc.paidAmount > 0 ? 'partial' : 'open';
      const hecho = await this.receivables
        .findOneAndUpdate(
          { _id: cxc._id, amount: cxc.amount, paidAmount: cxc.paidAmount, status: { $ne: 'void' } },
          {
            $inc: { amount: -abono },
            $push: {
              ajustes: {
                date: fechaColombia(),
                amount: abono,
                returnId: llave,
                motivo: `Descuento sin referencia (${registro.desde} a ${registro.hasta})`,
                userEmail: user.email,
              },
            },
            $set: { status },
          },
          { new: true },
        )
        .exec();
      if (!hecho) {
        // Un abono que entró a la vez: se deshace lo hecho y el cajero reintenta.
        if (abonado > 0) await this.revertirCartera(registro);
        throw new ConflictException('La cartera del cliente cambió mientras se registraba el descuento. Vuelve a intentarlo.');
      }
      falta -= abono;
      abonado += abono;
    }
    return abonado;
  }

  /** Deshace `abonarCartera` (la nota no se pudo emitir). Nunca lanza. */
  private async revertirCartera(registro: NotaSinReferenciaData): Promise<void> {
    if (!this.receivables) return;
    const llave = llaveCartera(registro.id);
    try {
      const cxcs = await this.receivables.find({ 'ajustes.returnId': llave }).exec();
      for (const cxc of cxcs) {
        const abono = (cxc.ajustes ?? []).filter((a) => a.returnId === llave).reduce((s, a) => s + a.amount, 0);
        const r = await this.receivables
          .findOneAndUpdate(
            { _id: cxc._id, 'ajustes.returnId': llave },
            { $inc: { amount: abono }, $pull: { ajustes: { returnId: llave } } },
            { new: true },
          )
          .exec();
        if (r) {
          const status = r.paidAmount >= r.amount ? 'paid' : r.paidAmount > 0 ? 'partial' : 'open';
          await this.receivables.updateOne({ _id: r._id }, { $set: { status } }).exec();
        }
      }
    } catch (err) {
      this.logger.error(
        `CONCILIAR: el descuento ${registro.id} se retiró pero la cartera no volvió a su valor: ${(err as Error).message}`,
      );
    }
  }

  /** Guarda la nota y completa caja y libro con el turno tomado. */
  private async terminar(
    registro: NotaSinReferenciaData,
    nota: NotaSinReferenciaEmitida,
    user: JwtUser,
    modo: 'caja' | 'sin_caja',
  ): Promise<NotaSinReferenciaData> {
    const turno = registro.procesandoHasta ?? null;
    try {
      await this.guardar(registro, {
        notaFiscal: nota as unknown as Record<string, unknown>,
        iva: cop(nota.iva),
        inc: cop(nota.inc),
        asignaciones: (nota.asignaciones ?? []).map((a) => ({
          saleId: a.saleId,
          productId: a.productId,
          amount: cop(a.valor),
          tax: cop(a.impuesto),
        })),
      });
      await this.completar(registro, user, modo);
    } finally {
      if (turno) {
        await this.model.soltarTurno(registro.id, turno).catch(() => undefined);
      }
    }
    this.notas.transmitirDetras(nota, user);
    return registro;
  }

  /**
   * Caja y libro. El efectivo solo sale de la caja con un cajero (`caja`); el
   * barrido (`sin_caja`) nunca la toca y deja la operación `pendiente_caja`.
   */
  private async completar(
    registro: NotaSinReferenciaData,
    user: JwtUser,
    modo: 'caja' | 'sin_caja',
  ): Promise<void> {
    const sedeId = registro.sedeId.toString();
    const enPlata = clampNonNegative(registro.amount - (registro.abonoCartera ?? 0));
    if (!registro.cajaHecha) {
      let hecha = true;
      if (registro.refundMethod === 'cash' && enPlata > 0) {
        if (modo === 'sin_caja') {
          hecha = false;
        } else {
          try {
            await this.caja.movement(
              {
                sedeId,
                type: 'out',
                amount: enPlata,
                reason: 'Descuento comercial a cliente',
                note: `Nota sin referencia ${String(registro.notaFiscal?.fullNumber ?? '')}`.trim(),
              } as never,
              user,
            );
          } catch (err) {
            hecha = false;
            this.logger.warn(
              `No se pudo registrar en caja el descuento ${registro.id}: ${(err as Error).message}`,
            );
          }
        }
      }
      if (hecha) await this.guardar(registro, { cajaHecha: true });
    }
    if (!registro.asientoHecho) {
      // A favor: el excedente sobre la cartera lo gasta en su próxima compra (idempotente).
      if (registro.refundMethod === 'credit_note') {
        await this.saldoFavor?.abonar({
          customerId: registro.customerId,
          customerName: registro.customerName,
          amount: enPlata,
          sourceType: 'nota_sin_referencia',
          sourceId: registro.id,
          sedeId,
          memo: `Descuento sin referencia (${registro.desde} a ${registro.hasta})`,
        });
      }
      await this.ledgerPosting.postSaleReturn({
        returnId: registro.id,
        saleNumber: '',
        date: fechaColombia(),
        sedeId,
        refundTotal: registro.amount,
        tax: registro.iva,
        consumptionTax: registro.inc,
        cogs: 0,
        refundMethod: registro.refundMethod,
        // Lo que bajó la cartera viva va contra la 1305, no por el medio.
        toReceivable: registro.abonoCartera ?? 0,
        sourceType: 'nota_sin_referencia',
        memo: `Descuento sin referencia a ${registro.customerName ?? registro.docNumber} (${registro.desde} a ${registro.hasta})`,
        userEmail: registro.userEmail,
      });
      await this.guardar(registro, { asientoHecho: true });
    }
    await this.guardar(registro, { estado: registro.cajaHecha && registro.asientoHecho ? 'completa' : 'pendiente_caja' });
  }

  /** Fija esos campos en la base y en la copia que lleva el flujo. */
  private async guardar(registro: NotaSinReferenciaData, cambios: CambiosNotaSinReferencia): Promise<void> {
    Object.assign(registro, cambios);
    await this.model.actualizar(registro.id, cambios);
  }

  /** Toma el turno de una operación abierta. `null` si otra petición lo tiene. */
  private async tomarTurno(id: string): Promise<NotaSinReferenciaData | null> {
    const ahora = new Date();
    return this.model.tomarTurno(id, new Date(ahora.getTime() + NotasSinReferenciaService.TURNO_MS), ahora);
  }

  /** Lo que falta de una operación con el turno tomado: cartera, nota, caja y libro. */
  private async continuar(
    registro: NotaSinReferenciaData,
    user: JwtUser,
    modo: 'caja' | 'sin_caja',
  ): Promise<NotaSinReferenciaData> {
    if (!registro.carteraHecha) {
      await this.guardar(registro, { abonoCartera: await this.abonarCartera(registro, user), carteraHecha: true });
    }
    // La nota es idempotente por operación: reemitirla devuelve la misma.
    const nota = await this.emitirNota(registro, user);
    return this.terminar(registro, nota, user, modo);
  }

  /**
   * Reintento con la misma llave: otra carga es 409; completa, se devuelve;
   * a medias, se toma el turno y se completa lo que falte.
   */
  private async reanudar(
    previa: NotaSinReferenciaData,
    dto: CreateNotaSinReferenciaDto,
    user: JwtUser,
  ): Promise<NotaSinReferenciaData> {
    const misma =
      previa.sedeId === dto.sedeId &&
      previa.customerId === dto.customerId &&
      previa.concepto === dto.concepto &&
      previa.desde === dto.desde &&
      previa.hasta === dto.hasta &&
      previa.amount === cop(dto.amount) &&
      previa.refundMethod === dto.refundMethod;
    if (!misma) {
      throw new ConflictException('Esa llave ya se usó para otro descuento, con otro cliente, periodo, monto o medio. Usa una llave nueva.');
    }
    if (previa.estado === 'completa') return previa;
    const registro = await this.tomarTurno(previa.id);
    if (!registro) {
      const ahora = await this.model.buscarPorId(previa.id);
      if (ahora?.estado === 'completa') return ahora;
      throw new ConflictException('El descuento se está procesando; reintenta en unos segundos.');
    }
    return this.continuar(registro, user, 'caja');
  }

  /**
   * Barrido de varadas (lo llama `DevolucionesVaradasBarrido` dentro del
   * `TenantContext` de cada empresa): termina las `en_curso` de hace más de
   * `VARADA_MS` sin turno vigente, con el usuario que las registró. Nunca toca
   * la caja: lo que solo espera el efectivo queda `pendiente_caja` para el
   * cajero. Las `pendiente_caja` no se barren.
   */
  async completarVaradas(): Promise<{ completadas: number; pendientesCaja: number; fallidas: number }> {
    const limite = new Date(Date.now() - NotasSinReferenciaService.VARADA_MS);
    const varadas = await this.model.listarVaradas(limite, new Date(), 100);
    const r = { completadas: 0, pendientesCaja: 0, fallidas: 0 };
    for (const v of varadas) {
      try {
        const registro = await this.tomarTurno(v.id);
        if (!registro) continue;
        const hecho = await this.continuar(registro, usuarioDelRegistro(registro), 'sin_caja');
        if (hecho.estado === 'completa') r.completadas += 1;
        else r.pendientesCaja += 1;
      } catch (err) {
        r.fallidas += 1;
        this.logger.warn(`Descuento sin referencia ${v.id} sigue en curso: ${(err as Error).message}`);
      }
    }
    return r;
  }
}

/** Quien registró la operación, con acceso solo a su sede (para el barrido). */
function usuarioDelRegistro(r: NotaSinReferenciaData): JwtUser {
  return {
    userId: r.userId,
    email: r.userEmail,
    name: r.userEmail,
    role: 'system',
    sedeIds: [r.sedeId],
    permissions: [],
  } as unknown as JwtUser;
}
