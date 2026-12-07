import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  PurchaseOrder,
  PurchaseOrderDocument,
} from '../infrastructure/schemas/purchase-order.schema';
import {
  Counter,
  CounterDocument,
} from '../../sales/infrastructure/schemas/counter.schema';
import {
  FinancePayable,
  FinancePayableDocument,
} from '../../finance/infrastructure/schemas/finance-payable.schema';
import { StockService } from '../../inventory/application/stock.service';
import { ProductsService } from '../../inventory/application/products.service';
import { TaxService } from '../../core-tax/application/tax.service';
import { LedgerPostingService } from '../../core-ledger/application/ledger-posting.service';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import {
  allowedSedeIds,
  assertSedeAccess,
} from '../../core-auth/domain/sede-access';
import { PurchaseOrderStatus } from '../domain/purchasing.constants';
import {
  Sede,
  SedeDocument,
} from '../../sedes/infrastructure/schemas/sede.schema';
import { BusinessService } from '../../control/application/business.service';
import { perfilFiscalDeSede } from '../../core-tax/application/perfil-fiscal';
import { admiteIvaDescontable } from '../../core-tax/domain/sale-tax';
import { cop } from '../../finance/domain/money.util';
import {
  CreatePurchaseOrderDto,
  PurchaseLineDto,
  ReceivePurchaseOrderDto,
  UpdatePurchaseOrderDto,
} from './dto/purchasing.dto';
import { contar } from '../../../shared/texto/contar';

@Injectable()
export class PurchasingService {
  constructor(
    @InjectModel(PurchaseOrder.name)
    private readonly orders: Model<PurchaseOrderDocument>,
    @InjectModel(FinancePayable.name)
    private readonly payables: Model<FinancePayableDocument>,
    @InjectModel(Counter.name)
    private readonly counterModel: Model<CounterDocument>,
    private readonly stock: StockService,
    private readonly products: ProductsService,
    private readonly tax: TaxService,
    private readonly ledgerPosting: LedgerPostingService,
    /** Responsabilidad de IVA de la sede: decide si el IVA de la compra descuenta. */
    @InjectModel(Sede.name)
    private readonly sedeModel: Model<SedeDocument>,
    /** Control-plane: el giro del negocio cuando el token no lo trae. */
    private readonly businesses: BusinessService,
  ) {}

  /**
   * Consecutivo de OC vía $inc atómico (no requiere transacciones). Usa la
   * colección de contadores compartida con la clave `purchase_order`, evitando
   * el reuso de números al borrar docs o bajo concurrencia (campo unique).
   */
  private async nextNumber(): Promise<string> {
    const counter = await this.counterModel
      .findOneAndUpdate(
        { _id: 'purchase_order' },
        { $inc: { seq: 1 } },
        { upsert: true, new: true },
      )
      .exec();
    return `OC-${String(counter.seq).padStart(6, '0')}`;
  }

  /**
   * Calcula subtotal e impuesto de cada renglón (tarifa vigente del código).
   *
   * Un renglón puede venir en la PRESENTACIÓN de compra —3 bultos a $95.000 el
   * bulto— porque así llega la factura del proveedor. La plata sale igual en
   * los dos casos (3 × 95.000 = 75.000 g × 3,80), así que aquí no cambia nada
   * del cálculo: lo único que se hace es copiar la presentación al renglón para
   * que el inventario sepa convertir al recibir.
   */
  private async buildLines(dtoLines: PurchaseLineDto[]) {
    const lines = [];
    let subtotal = 0;
    let taxAmount = 0;
    for (const l of dtoLines) {
      const lineSub = cop(l.unitCost * l.qty);
      let lineTax = 0;
      if (l.taxCode) {
        const computed = await this.tax.compute(l.taxCode, lineSub);
        lineTax = computed.taxAmount;
      }
      subtotal += lineSub;
      taxAmount += lineTax;

      // Presentación de compra: se resuelve al crear la orden y se congela en
      // el renglón. Sin producto enlazado no hay de dónde sacarla, y sin
      // presentación definida se rechaza en vez de asumir factor 1: "3 bultos"
      // entrando como 3 gramos dejaría el inventario en nada.
      let purchaseUnit: string | undefined;
      let purchaseFactor: number | undefined;
      if (l.inPurchaseUnits) {
        if (!l.productId) {
          throw new BadRequestException(
            `El renglón "${l.description}" no está enlazado a un producto, así que no se sabe qué trae un ${l.description}`,
          );
        }
        const product = await this.products.getOrFail(l.productId);
        // El tamaño del renglón (el del proveedor) manda sobre el de la ficha.
        if (l.purchaseFactor) {
          purchaseUnit = product.purchaseUnit || 'unidad del proveedor';
          purchaseFactor = l.purchaseFactor;
        } else {
          if (!product.purchaseUnit || !product.purchaseFactor) {
            throw new BadRequestException(
              `${product.name} no tiene definida una presentación de compra: defínela en su ficha o registra la cantidad en ${product.unit}`,
            );
          }
          purchaseUnit = product.purchaseUnit;
          purchaseFactor = product.purchaseFactor;
        }
      }

      lines.push({
        productId: l.productId ? new Types.ObjectId(l.productId) : undefined,
        description: l.description,
        qty: l.qty,
        qtyReceived: 0,
        unitCost: l.unitCost,
        inPurchaseUnits: Boolean(l.inPurchaseUnits),
        purchaseUnit,
        purchaseFactor,
        taxCode: l.taxCode,
        subtotal: lineSub,
        taxAmount: lineTax,
      });
    }
    return { lines, subtotal, taxAmount, total: subtotal + taxAmount };
  }

  async create(
    dto: CreatePurchaseOrderDto,
    user: JwtUser,
  ): Promise<PurchaseOrderDocument> {
    assertSedeAccess(user, dto.sedeId);
    const { lines, subtotal, taxAmount, total } = await this.buildLines(
      dto.lines,
    );
    return this.orders.create({
      number: await this.nextNumber(),
      sedeId: new Types.ObjectId(dto.sedeId),
      supplierId: dto.supplierId
        ? new Types.ObjectId(dto.supplierId)
        : undefined,
      supplierName: dto.supplierName,
      status: dto.send ? 'sent' : 'draft',
      issueDate: dto.issueDate,
      expectedDate: dto.expectedDate,
      lines,
      subtotal,
      taxAmount,
      total,
      note: dto.note,
      createdByEmail: user.email,
    });
  }

  async list(
    user: JwtUser,
    query: { sedeId?: string; status?: PurchaseOrderStatus },
  ): Promise<PurchaseOrderDocument[]> {
    const filter: Record<string, unknown> = {};
    const scope = this.resolveScope(user, query.sedeId);
    if (scope) {
      filter.sedeId = { $in: scope.map((id) => new Types.ObjectId(id)) };
    }
    if (query.status) filter.status = query.status;
    return this.orders.find(filter).sort({ createdAt: -1 }).exec();
  }

  async get(id: string, user: JwtUser): Promise<PurchaseOrderDocument> {
    const po = await this.orders.findById(id).exec();
    if (!po) throw new NotFoundException('Orden de compra no encontrada');
    assertSedeAccess(user, po.sedeId.toString());
    return po;
  }

  async update(
    id: string,
    dto: UpdatePurchaseOrderDto,
    user: JwtUser,
  ): Promise<PurchaseOrderDocument> {
    const po = await this.get(id, user);
    if (po.status !== 'draft') {
      throw new BadRequestException(
        'Solo se puede editar una orden en borrador',
      );
    }
    if (dto.supplierId !== undefined) {
      po.supplierId = new Types.ObjectId(dto.supplierId);
    }
    if (dto.supplierName !== undefined) po.supplierName = dto.supplierName;
    if (dto.expectedDate !== undefined) po.expectedDate = dto.expectedDate;
    if (dto.note !== undefined) po.note = dto.note;
    if (dto.lines) {
      const { lines, subtotal, taxAmount, total } = await this.buildLines(
        dto.lines,
      );
      po.lines = lines as unknown as typeof po.lines;
      po.subtotal = subtotal;
      po.taxAmount = taxAmount;
      po.total = total;
    }
    await po.save();
    return po;
  }

  async send(id: string, user: JwtUser): Promise<PurchaseOrderDocument> {
    const po = await this.get(id, user);
    if (po.status !== 'draft') {
      throw new BadRequestException('La orden ya fue enviada o procesada');
    }
    po.status = 'sent';
    await po.save();
    return po;
  }

  async cancel(id: string, user: JwtUser): Promise<PurchaseOrderDocument> {
    const po = await this.get(id, user);
    if (po.status === 'received' || po.status === 'partial') {
      throw new BadRequestException(
        'No se anula una orden con mercancía ya recibida',
      );
    }
    po.status = 'cancelled';
    await po.save();
    return po;
  }

  /**
   * Recibe (parcial o total): entra a inventario y actualiza el estado.
   *
   * Idempotencia / seguridad ante fallos parciales (Mongo standalone, sin
   * transacciones): el avance de `qtyReceived` de CADA renglón se persiste de
   * forma ATÓMICA y CONDICIONAL (`findOneAndUpdate` con guarda
   * `qtyReceived + qty <= qty`) ANTES de ingresar el stock de ese renglón. Así:
   *  - Un reintento tras un fallo posterior NO vuelve a ingresar lo ya recibido:
   *    el guard rechaza la sobre-recepción y el renglón se salta.
   *  - La recepción parcial existente se conserva (solo avanza lo pendiente).
   * La CxP no se duplica en reintentos: al saltarse los renglones ya recibidos,
   * `receivedValue` queda en 0 y la creación de la CxP se omite.
   * Nota: la única ventana no cubierta es un crash ENTRE reservar el renglón y
   * el `stock.entry`; en ese caso el renglón queda "reservado" pero sin stock y
   * requiere ajuste manual (se registra un log). Es preferible a la doble
   * entrada silenciosa que existía antes.
   */
  async receive(
    id: string,
    dto: ReceivePurchaseOrderDto,
    user: JwtUser,
  ): Promise<PurchaseOrderDocument> {
    const po = await this.get(id, user);
    if (po.status === 'cancelled' || po.status === 'received') {
      throw new BadRequestException(
        `No se puede recibir una orden ${po.status === 'received' ? 'ya recibida' : 'anulada'}`,
      );
    }

    // IVA de la factura: descontable (2408) para el responsable de IVA; mayor
    // valor del costo del inventario para quien no lo es o causa INC (arts.
    // 437 y 488 ET; NIIF Pymes 13.6). Mismo perfil fiscal que la venta.
    const descuentaIva = admiteIvaDescontable(
      await perfilFiscalDeSede(
        { sedes: this.sedeModel, businesses: this.businesses },
        po.sedeId.toString(),
      ),
    );

    // Todo lo que se puede rechazar se rechaza aquí, ANTES de reservar nada.
    // Validar a mitad del recorrido dejaba los renglones anteriores ya
    // ingresados al inventario y la llamada abortada antes de crear la cuenta
    // por pagar y el asiento: mercancía adentro que no se le debía a nadie.
    for (const rl of dto.lines) {
      const line = po.lines[rl.lineIndex];
      if (!line) {
        throw new BadRequestException(
          `Renglón ${rl.lineIndex} inexistente en la orden`,
        );
      }
      const remaining = line.qty - line.qtyReceived;
      if (rl.qty > remaining) {
        throw new BadRequestException(
          `El renglón "${line.description}" solo tiene ${contar(remaining, 'unidad pendiente', 'unidades pendientes')} por recibir`,
        );
      }
      if (!line.productId || rl.expiresAt) continue;
      const product = await this.products
        .getOrFail(line.productId.toString())
        .catch(() => null);
      if (product?.perishable) {
        throw new BadRequestException(
          `"${line.description}" es perecedero: indica la fecha de vencimiento del lote`,
        );
      }
    }

    let receivedValue = 0;
    let receivedTax = 0;
    // Renglones que de verdad entraron en ESTA llamada: son los que lleva la
    // recepción, su cuenta por pagar y su asiento.
    const recibidos: typeof dto.lines = [];
    // Si la entrada al inventario de un renglón falla, los anteriores ya
    // entraron y no se pueden deshacer: se cierra la recepción con ellos y el
    // error se informa al final.
    let fallo: { descripcion: string; error: unknown } | null = null;
    for (const rl of dto.lines) {
      const line = po.lines[rl.lineIndex];
      if (!line) continue; // ya validado arriba

      // Reserva ATÓMICA del avance del renglón ANTES de ingresar stock: el
      // guard `qtyReceived <= qty - rl.qty` evita que un reintento (o dos
      // recepciones concurrentes) apliquen la misma cantidad dos veces. Si
      // otro proceso ya lo recibió, findOneAndUpdate no encuentra el doc y se
      // salta el renglón (sin doble ingreso).
      const advanced = await this.orders
        .findOneAndUpdate(
          {
            _id: po._id,
            [`lines.${rl.lineIndex}.qtyReceived`]: { $lte: line.qty - rl.qty },
          },
          { $inc: { [`lines.${rl.lineIndex}.qtyReceived`]: rl.qty } },
          { new: true },
        )
        .exec();
      if (!advanced) {
        // El renglón ya fue recibido por otra operación/reintento: no re-ingresar.
        continue;
      }

      // IVA de lo recibido: la parte del IVA del renglón por lo acumulado menos
      // la que ya llevaban las recepciones anteriores. Las parciales suman
      // exactamente el IVA del renglón, sin fracciones de peso.
      const ivaRenglon = line.taxAmount ?? 0;
      const acumulado =
        advanced.lines[rl.lineIndex]?.qtyReceived ?? line.qtyReceived + rl.qty;
      const lineTax =
        line.qty > 0
          ? cop((ivaRenglon * acumulado) / line.qty) -
            cop((ivaRenglon * (acumulado - rl.qty)) / line.qty)
          : 0;

      // Entra al inventario únicamente si el renglón está mapeado a un producto.
      if (line.productId) {
        try {
          await this.stock.entry(
            {
              productId: line.productId.toString(),
              sedeId: po.sedeId.toString(),
              qty: rl.qty,
              // Sin IVA descontable, el IVA es costo: el lote lo lleva para que
              // el costo de venta (FEFO) lo recoja.
              unitCost:
                descuentaIva || line.qty <= 0
                  ? line.unitCost
                  : line.unitCost + ivaRenglon / line.qty,
              // Si el renglón vino en bultos, el inventario convierte: entran
              // 75.000 g a $3,80 y no 3 unidades a $95.000.
              inPurchaseUnits: line.inPurchaseUnits || undefined,
              // El factor quedó congelado al crear la orden: si la ficha cambió
              // entre el pedido y la llegada, manda lo que se pidió.
              purchaseFactor: line.inPurchaseUnits
                ? line.purchaseFactor || undefined
                : undefined,
              lotCode: rl.lotCode,
              supplier: po.supplierName,
              supplierId: po.supplierId?.toString(),
              expiresAt: rl.expiresAt,
              note: `Recepción ${po.number}`,
            },
            user,
          );
        } catch (err) {
          // La entrada va en su propia transacción: si lanzó, no movió nada.
          // Se devuelve la reserva para que el renglón se pueda recibir otra
          // vez, en vez de quedar "recibido" sin mercancía.
          await this.orders
            .updateOne(
              { _id: po._id },
              { $inc: { [`lines.${rl.lineIndex}.qtyReceived`]: -rl.qty } },
            )
            .exec();
          fallo = { descripcion: line.description, error: err };
          break;
        }
      }
      // Mantén el documento en memoria sincronizado con el avance persistido.
      line.qtyReceived += rl.qty;
      receivedValue += cop(line.unitCost * rl.qty);
      receivedTax += lineTax;
      recibidos.push(rl);
    }

    // Genera CxP por el TOTAL de la factura (base + IVA) reservado en ESTA
    // llamada: es lo que se le debe al proveedor. Como el
    // avance de qtyReceived se reserva atómicamente arriba, un reintento del
    // mismo request no vuelve a reservar nada (los renglones se saltan con
    // `continue`), `receivedValue` queda en 0 y NO se crea una CxP duplicada.
    // Cada recepción parcial legítima sí genera su propia CxP (comportamiento
    // esperado), enlazada al receipt vía payableId.
    let payableId: Types.ObjectId | undefined;
    if (dto.generatePayable && receivedValue > 0) {
      const dueDate = dto.dueDate ?? this.addDays(dto.date, 30);
      const [payable] = await this.payables.create([
        {
          sedeId: po.sedeId,
          supplierId: po.supplierId,
          supplierName: po.supplierName,
          docNumber: dto.docNumber ?? po.number,
          issueDate: dto.date,
          dueDate,
          amount: receivedValue + receivedTax,
          paidAmount: 0,
          status: 'open',
          payments: [],
          note: `Compra ${po.number}`,
          createdByEmail: user.email,
        },
      ]);
      payableId = payable?._id;
    }

    // Si un reintento no reservó nada (todo estaba ya recibido), no dejamos
    // rastro fantasma: ni receipt, ni asiento contable, ni cambio de estado.
    if (receivedValue === 0) {
      if (fallo) throw fallo.error;
      return po;
    }

    // Id propio de la recepción: estable y único aunque dos recepciones
    // concurrentes lean la orden con el mismo número de recepciones. Es el
    // sourceId del asiento, y el ledger descarta un sourceId repetido.
    const receiptOid = new Types.ObjectId();
    const receipt = {
      _id: receiptOid,
      date: dto.date,
      lines: recibidos.map((l) => ({
        lineIndex: l.lineIndex,
        qty: l.qty,
        lotCode: l.lotCode,
        expiresAt: l.expiresAt,
      })),
      note: dto.note,
      userEmail: user.email,
      payableId,
    } as unknown as (typeof po.receipts)[number];
    po.receipts.push(receipt);

    po.status = this.computeStatus(po);
    // El avance de qtyReceived ya se persistió atómicamente arriba; aquí solo
    // se guardan los metadatos. La recepción se AGREGA ($push): reescribir la
    // lista con $set borraría la de una recepción concurrente. Tampoco se toca
    // `lines` (evita pisar el avance persistido si hubo carrera).
    await this.orders
      .updateOne(
        { _id: po._id },
        { $push: { receipts: receipt }, $set: { status: po.status } },
      )
      .exec();

    // Asiento de la recepción: Inventario (+ IVA descontable) contra CxP, si se
    // generó, o contra el medio con que se pagó de contado. Best-effort.
    await this.ledgerPosting.postPurchaseReceipt({
      receiptId: `${po._id.toString()}:${receiptOid.toString()}`,
      date: dto.date,
      sedeId: po.sedeId.toString(),
      amount: descuentaIva ? receivedValue : receivedValue + receivedTax,
      ivaDescontable: descuentaIva ? receivedTax : 0,
      onCredit: !!dto.generatePayable,
      paymentMethod: dto.paymentMethod,
      number: po.number,
      userEmail: user.email,
    });

    if (fallo) {
      const motivo =
        fallo.error instanceof Error
          ? fallo.error.message
          : String(fallo.error);
      throw new BadRequestException(
        `Entraron ${contar(recibidos.length, 'renglón', 'renglones')} con su recepción y su asiento, pero "${fallo.descripcion}" no entró: ${motivo}. Corrígelo y recíbelo otra vez; lo que ya entró no se repite.`,
      );
    }
    return po;
  }

  private computeStatus(po: PurchaseOrderDocument): PurchaseOrderStatus {
    const fullyReceived = po.lines.every((l) => l.qtyReceived >= l.qty);
    if (fullyReceived) return 'received';
    const anyReceived = po.lines.some((l) => l.qtyReceived > 0);
    return anyReceived ? 'partial' : po.status;
  }

  private addDays(date: string, days: number): string {
    const d = new Date(`${date}T00:00:00`);
    d.setDate(d.getDate() + days);
    return d.toLocaleDateString('en-CA');
  }

  private resolveScope(user: JwtUser, sedeId?: string): string[] | null {
    if (sedeId) {
      assertSedeAccess(user, sedeId);
      return [sedeId];
    }
    return allowedSedeIds(user);
  }
}
