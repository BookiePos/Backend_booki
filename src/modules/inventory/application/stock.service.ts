import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import {
  EXISTENCIA_REPOSITORY,
  type ExistenciaRepository,
} from '../domain/repositories/existencia.repository';
import {
  LOTE_REPOSITORY,
  type LoteRepository,
} from '../domain/repositories/lote.repository';
import {
  MOVIMIENTO_REPOSITORY,
  type MovimientoRepository,
} from '../domain/repositories/movimiento.repository';
import {
  PRODUCTO_REPOSITORY,
  type ProductoRepository,
} from '../domain/repositories/producto.repository';
import {
  TRANSACCION_INVENTARIO,
  type TransaccionInventario,
  type UnidadDeTrabajo,
} from '../domain/repositories/unidad-de-trabajo';
import type {
  EstadoVencimiento,
  ExistenciaData,
  LoteData,
  MovimientoData,
} from '../domain/existencias';
import type { ProductoData, ProductoListado } from '../domain/producto';
import { esIdValido } from '../domain/id-valido';
import { ProductsService } from './products.service';
import { SedesService } from '../../sedes/application/sedes.service';
import { StockEntryDto } from './dto/stock-entry.dto';
import { StockAdjustDto } from './dto/stock-adjust.dto';
import { StockCountDto, StockCountResult } from './dto/stock-count.dto';
import { StockTransferDto } from './dto/stock-transfer.dto';
import { ImportStockRow, ImportStockResult } from './dto/import-stock.dto';
import { MovementType, WASTE_REASONS } from '../domain/inventory.constants';
import { packsToStockQty, unitCostFromPack } from '../domain/purchase-unit';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { assertSedeAccess } from '../../core-auth/domain/sede-access';
import { cop } from '../../finance/domain/money.util';

export interface ConsumedPortion {
  lot?: LoteData;
  qty: number;
}

/** Línea de venta a descontar del stock de una sede. */
export interface SaleLineInput {
  productId: string;
  qty: number;
}

/** Resultado del descuento de una línea vendida (para derivar costos). */
export interface SoldLine {
  product: ProductoData;
  portions: ConsumedPortion[];
}

/**
 * Los mismos tipos con nombre neutral: consumir stock no siempre es vender
 * (producción transforma). Se declaran como alias para no duplicar la forma ni
 * obligar al módulo de producción a hablar de "ventas".
 */
export type ConsumeLineInput = SaleLineInput;
export type ConsumedLine = SoldLine;

/** Sede con la forma mínima con que se muestra dentro de otra fila. */
interface SedeRef {
  _id: string;
  code: string;
  name: string;
}

/** Copia de `obj` con solo `campos` (los definidos) más su `_id`. */
function proyectar<T extends { id: string }>(
  obj: T,
  campos: readonly (keyof T)[],
): Record<string, unknown> {
  const out: Record<string, unknown> = { _id: obj.id };
  for (const campo of campos) {
    if (obj[campo] !== undefined) out[campo as string] = obj[campo];
  }
  return out;
}

@Injectable()
export class StockService {
  constructor(
    @Inject(EXISTENCIA_REPOSITORY)
    private readonly existencias: ExistenciaRepository,
    @Inject(LOTE_REPOSITORY)
    private readonly lotes: LoteRepository,
    @Inject(MOVIMIENTO_REPOSITORY)
    private readonly movimientos: MovimientoRepository,
    @Inject(TRANSACCION_INVENTARIO)
    private readonly transaccion: TransaccionInventario,
    private readonly products: ProductsService,
    private readonly sedes: SedesService,
    // Producto y categoría solo se leen para armar las respuestas con su
    // producto resuelto (lo que antes hacía `populate`), y para borrar la ficha
    // dentro de la transacción de `removeProduct`.
    @Inject(PRODUCTO_REPOSITORY)
    private readonly productos: ProductoRepository,
  ) {}

  /** Ejecuta `fn` dentro de una transacción (ver `TransaccionInventario`). */
  private withTransaction<T>(
    fn: (unidad?: UnidadDeTrabajo) => Promise<T>,
  ): Promise<T> {
    return this.transaccion.ejecutar(fn);
  }

  // ─── Entradas ──────────────────────────────────────────────────────────────

  /**
   * Ingresa mercancía a una sede.
   *
   * `opts.movementType` existe para que quien produce (o cualquier flujo que
   * NO sea una compra) quede identificado en el kardex sin duplicar los ~60
   * renglones de esta función. Por omisión es 'entry', que es lo que registra
   * una recepción de proveedor.
   */
  async entry(
    dto: StockEntryDto,
    user: JwtUser,
    opts: { movementType?: MovementType } = {},
  ) {
    assertSedeAccess(user, dto.sedeId);
    const product = await this.products.getOrFail(dto.productId);
    if (!product.active) {
      throw new BadRequestException('El producto está inactivo');
    }
    if (product.perishable && !dto.expiresAt) {
      throw new BadRequestException(
        'Un producto perecedero requiere fecha de vencimiento en la entrada',
      );
    }
    await this.sedes.findOrFail(dto.sedeId);
    const sedeId = dto.sedeId;

    // La mercancía llega como la despacha el proveedor —3 bultos de harina—,
    // no en la unidad en que se consume. Si la entrada viene marcada así, la
    // cantidad se multiplica por el factor del producto (75.000 g) y el precio
    // del bulto se reexpresa por gramo. La conversión se hace AQUÍ y no en la
    // pantalla: es la misma cuenta para la recepción, el POS y lo que venga
    // después, y tenerla repetida en cada pantalla fue justo lo que obligó a
    // poner un parche que adivinaba la unidad de compra.
    // El renglón puede traer su propio tamaño (la bolsa de 2,5 kg de este
    // proveedor); si no, manda la presentación de la ficha.
    const factorEntrada = dto.purchaseFactor ?? product.purchaseFactor;
    if (dto.inPurchaseUnits && !factorEntrada) {
      throw new BadRequestException(
        `${product.name} no tiene definida una presentación de compra`,
      );
    }
    const factor = dto.inPurchaseUnits ? factorEntrada : undefined;
    const qty = packsToStockQty(dto.qty, factor);
    // Se guarda aparte del costo efectivo porque abajo decide si el producto
    // actualiza su "último costo de compra": solo cuando el usuario lo digitó.
    const enteredCost =
      dto.unitCost !== undefined
        ? unitCostFromPack(dto.unitCost, factor)
        : undefined;
    const unitCost = enteredCost ?? product.cost ?? 0;

    return this.withTransaction(async (unidad) => {
      // La primera compra REAL retira el saldo de ejemplo: si no, la valorización
      // (existencias × costo) contaría las unidades de muestra como compradas.
      if ((opts.movementType ?? 'entry') === 'entry') {
        await this.darDeBajaMuestra(product.id, sedeId, user, unidad);
      }
      const item = await this.existencias.sumar(product.id, sedeId, qty, unidad);

      let lot: LoteData | undefined;
      if (product.trackLots) {
        lot = await this.lotes.crear(
          {
            productId: product.id,
            sedeId,
            lotCode: dto.lotCode?.trim() || this.generateLotCode(),
            // Sin proveedor en la entrada, hereda el habitual del producto.
            supplier: dto.supplier?.trim() || product.supplier || undefined,
            supplierId: dto.supplierId || (product.supplierId ?? undefined),
            expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
            qty,
            initialQty: qty,
            unitCost,
            receivedAt: new Date(),
          },
          unidad,
        );
      }

      const [movement] = await this.movimientos.registrar(
        [
          {
            type: opts.movementType ?? ('entry' satisfies MovementType),
            productId: product.id,
            sedeId,
            lotId: lot?.id,
            delta: qty,
            balanceAfter: item.qty,
            unitCost,
            note: dto.note,
            userId: user.userId,
            userEmail: user.email,
          },
        ],
        { unidad },
      );

      // Último costo de compra como referencia del producto, ya por unidad de
      // consumo: si vino el precio del bulto, lo que se guarda es el del gramo.
      if (enteredCost !== undefined && enteredCost !== product.cost) {
        await this.productos.actualizar(product.id, { cost: enteredCost }, unidad);
      }

      return { item, lot, movement };
    });
  }

  /**
   * Existencias de EJEMPLO de una plantilla de arranque (ítem 6.6).
   *
   * El POS no vende con stock 0, así que la plantilla necesita dejar algo. Pero
   * NO es una compra: entra con costo 0, movimiento `sample`, sin lote, sin
   * tocar `product.cost` y sin asiento. Así no se valoriza inventario que
   * nunca se pagó ni se mezcla con el FIFO de las compras reales. Solo siembra
   * si ese producto aún no tiene fila de stock en la sede (idempotente).
   */
  async sembrarMuestra(
    dto: { productId: string; sedeId: string; qty: number },
    user: JwtUser,
  ): Promise<boolean> {
    assertSedeAccess(user, dto.sedeId);
    const product = await this.products.getOrFail(dto.productId);
    await this.sedes.findOrFail(dto.sedeId);
    const sedeId = dto.sedeId;
    const hay = await this.existencias.existe(product.id, sedeId);
    if (hay) return false;
    return this.withTransaction(async (unidad) => {
      const item = await this.existencias.crear(product.id, sedeId, dto.qty, unidad);
      await this.movimientos.registrar(
        [
          {
            type: 'sample' satisfies MovementType,
            productId: product.id,
            sedeId,
            delta: dto.qty,
            balanceAfter: item.qty,
            unitCost: 0,
            note: 'Existencias de ejemplo de la plantilla (sin costo)',
            userId: user.userId,
            userEmail: user.email,
          },
        ],
        { unidad },
      );
      return true;
    });
  }

  /**
   * Da de baja el saldo de ejemplo al llegar la primera entrada real: un
   * movimiento `sample` NEGATIVO de costo 0 por lo que quede de la muestra
   * (lo sembrado menos lo ya vendido; nunca más que el stock). Se hace una sola
   * vez: si ya hay una baja de muestra, no vuelve a tocar nada, y así una
   * compra posterior jamás se come stock real.
   */
  private async darDeBajaMuestra(
    productId: string,
    sedeId: string,
    user: JwtUser,
    unidad?: UnidadDeTrabajo,
  ): Promise<void> {
    const resumen = await this.movimientos.resumenDeMuestra(productId, sedeId, unidad);
    if (!resumen || resumen.sembrado <= 0 || resumen.bajas > 0) return;
    const actual = await this.existencias.buscar(productId, sedeId, unidad);
    const baja = Math.min(resumen.sembrado, actual?.qty ?? 0);
    if (baja <= 0) return;
    const item = await this.existencias.sumar(productId, sedeId, -baja, unidad);
    await this.movimientos.registrar(
      [
        {
          type: 'sample' satisfies MovementType,
          productId,
          sedeId,
          delta: -baja,
          balanceAfter: item.qty,
          unitCost: 0,
          note: 'Baja de las existencias de ejemplo al llegar la primera entrada real',
          userId: user.userId,
          userEmail: user.email,
        },
      ],
      { unidad },
    );
  }

  /**
   * Retira las existencias de ejemplo: borra la fila de stock de los productos
   * cuya historia es SOLO de ejemplo y ventas. Si alguno ya recibió una compra,
   * un ajuste o un traslado, se conserva (es inventario real de la persona).
   * Devuelve los ids que quedaron limpios.
   */
  async quitarMuestras(productIds: string[]): Promise<string[]> {
    const limpios: string[] = [];
    for (const id of productIds) {
      if (await this.movimientos.tieneHistoriaReal(id)) continue;
      await this.existencias.eliminarDeProducto(id);
      limpios.push(id);
    }
    return limpios;
  }

  // ─── Ajustes y mermas ──────────────────────────────────────────────────────

  async adjust(dto: StockAdjustDto, user: JwtUser) {
    assertSedeAccess(user, dto.sedeId);
    const product = await this.products.getOrFail(dto.productId);
    await this.sedes.findOrFail(dto.sedeId);
    const sedeId = dto.sedeId;

    if (dto.direction === 'add') {
      // Un perecedero no puede entrar sin vencimiento (rompería el FEFO).
      if (product.perishable && !dto.expiresAt) {
        throw new BadRequestException(
          'Un ajuste positivo de un producto perecedero requiere fecha de vencimiento',
        );
      }
      return this.withTransaction(async (unidad) => {
        const item = await this.existencias.sumar(product.id, sedeId, dto.qty, unidad);

        let lot: LoteData | undefined;
        if (product.trackLots) {
          lot = await this.lotes.crear(
            {
              productId: product.id,
              sedeId,
              lotCode: dto.lotCode?.trim() || this.generateLotCode('AJ'),
              expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
              qty: dto.qty,
              initialQty: dto.qty,
              unitCost: product.cost ?? 0,
              receivedAt: new Date(),
            },
            unidad,
          );
        }

        const [movement] = await this.movimientos.registrar(
          [
            {
              type: 'adjust_in' satisfies MovementType,
              productId: product.id,
              sedeId,
              lotId: lot?.id,
              delta: dto.qty,
              balanceAfter: item.qty,
              reason: dto.reason,
              note: dto.note,
              userId: user.userId,
              userEmail: user.email,
            },
          ],
          { unidad },
        );
        return { item, movement };
      });
    }

    // direction === 'remove': merma o ajuste negativo, consumiendo lotes FEFO.
    const type: MovementType = WASTE_REASONS.includes(dto.reason)
      ? 'waste'
      : 'adjust_out';

    return this.withTransaction(async (unidad) => {
      const { item, portions } = await this.consume(
        product,
        sedeId,
        dto.qty,
        unidad,
        dto.lotId,
      );
      const movements = await this.recordExits(
        type,
        product,
        sedeId,
        item,
        portions,
        unidad,
        { reason: dto.reason, note: dto.note, user },
      );
      return { item, movements };
    });
  }

  /**
   * Aplica un conteo físico: la planilla que se llena recorriendo la bodega.
   *
   * No suma ni resta lo que le digan — DEJA la existencia en lo contado. El
   * estante es la verdad; la diferencia contra lo que el sistema creía es el
   * ajuste, y puede salir para cualquier lado. Esa es toda la diferencia con
   * `importStock`, que suma cada fila como entrada: usar aquello para contar
   * duplica el inventario, que es exactamente lo que pasaba hasta hoy.
   *
   * Reutiliza `adjust` con razón `conteo`, así que el kardex, los lotes, el
   * FEFO y el control de acceso por sede salen gratis y con el mismo
   * comportamiento que un ajuste hecho a mano. Sale una transacción por
   * producto en vez de una sola grande: es más lento, pero un producto que
   * falle no puede tumbar el conteo entero, y un conteo se hace una vez a la
   * semana con la persiana abajo.
   *
   * Cada fila es independiente: lo que no se pueda ajustar se reporta con su
   * motivo y el resto del conteo se aplica igual.
   */
  async applyCount(
    dto: StockCountDto,
    user: JwtUser,
  ): Promise<StockCountResult> {
    assertSedeAccess(user, dto.sedeId);
    await this.sedes.findOrFail(dto.sedeId);
    const sedeId = dto.sedeId;

    const result: StockCountResult = {
      total: dto.rows.length,
      adjusted: 0,
      unchanged: 0,
      addedQty: 0,
      removedQty: 0,
      addedValue: 0,
      removedValue: 0,
      moved: [],
      errors: [],
    };

    const note = dto.note?.trim() || 'Conteo físico';

    for (const row of dto.rows) {
      let nombre = row.productId;
      try {
        const product = await this.products.getOrFail(row.productId);
        nombre = product.name;

        // La existencia se lee AHORA, no cuando se generó la planilla: entre
        // una cosa y otra pudo venderse algo. Un producto que nunca ha entrado
        // a esta sede no tiene fila de existencias todavía, y eso es un cero
        // legítimo —puede aparecer en el estante y hay que registrarlo—.
        const item = await this.existencias.buscar(product.id, sedeId);
        const actual = item?.qty ?? 0;

        if (row.expected !== undefined && row.expected !== actual) {
          result.moved.push({
            productId: row.productId,
            name: product.name,
            expected: row.expected,
            actual,
          });
        }

        const delta = row.counted - actual;
        // Los insumos se miden en gramos: por debajo de esto la diferencia es
        // del redondeo de la balanza, no del inventario.
        if (Math.abs(delta) < 0.0005) {
          result.unchanged += 1;
          continue;
        }

        // Un perecedero que aparece de más necesita saber cuándo vence, o
        // rompería el FEFO. No hay forma de adivinarlo desde una planilla, así
        // que esa fila se devuelve para registrarla como entrada de verdad.
        if (delta > 0 && product.perishable) {
          throw new Error(
            'Apareció de más y es perecedero: regístralo como entrada de mercancía para poder ponerle el vencimiento',
          );
        }

        await this.adjust(
          {
            productId: row.productId,
            sedeId: dto.sedeId,
            direction: delta > 0 ? 'add' : 'remove',
            qty: Math.abs(delta),
            reason: 'conteo',
            note,
          } as StockAdjustDto,
          user,
        );

        result.adjusted += 1;
        // El valor se calcula con el costo del producto y no con el de cada
        // lote: es para que el dueño vea de un vistazo cuánta plata se fue en
        // faltantes, no para contabilizarlo.
        const valor = cop(Math.abs(delta) * (product.cost ?? 0));
        if (delta > 0) {
          result.addedQty += Math.abs(delta);
          result.addedValue += valor;
        } else {
          result.removedQty += Math.abs(delta);
          result.removedValue += valor;
        }
      } catch (err) {
        result.errors.push({
          productId: row.productId,
          name: nombre,
          message: err instanceof Error ? err.message : 'Error desconocido',
        });
      }
    }

    return result;
  }

  /**
   * Carga masiva de existencias desde filas de CSV: cada fila es una ENTRADA
   * (suma stock) de un producto (por SKU) en una sede (por nombre o código).
   * Reutiliza `entry`, así que respeta lotes, costo, vencimiento de perecederos
   * y el control de acceso por sede del usuario. Procesa fila por fila: un error
   * en una no aborta el resto (se acumula con su número de fila).
   */
  async importStock(
    rows: ImportStockRow[],
    user: JwtUser,
  ): Promise<ImportStockResult> {
    const result: ImportStockResult = {
      total: rows.length,
      imported: 0,
      errors: [],
    };

    // Índice de sedes por nombre y por código (normalizados) → id.
    const norm = (s: string): string =>
      s.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const sedes = await this.sedes.list();
    const sedeByKey = new Map<string, string>();
    for (const s of sedes) {
      sedeByKey.set(norm(s.name), s.id);
      if (s.code) sedeByKey.set(norm(s.code), s.id);
    }

    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (!row) continue;
      const line = i + 2; // fila 1 = encabezado del CSV
      const sku = row.sku?.trim().toUpperCase() ?? '';
      const sedeLabel = row.sede?.trim() ?? '';
      try {
        if (!sku) throw new Error('Falta el SKU');
        const product = await this.products.findBySku(sku);
        if (!product) throw new Error(`No existe un producto con SKU ${sku}`);

        if (!sedeLabel) throw new Error('Falta la sede');
        const sedeId = sedeByKey.get(norm(sedeLabel));
        if (!sedeId) throw new Error(`No existe la sede "${sedeLabel}"`);

        const qty = row.qty;
        if (qty === undefined || !(qty > 0)) {
          throw new Error('La cantidad debe ser mayor a 0');
        }

        await this.entry(
          {
            productId: product.id,
            sedeId,
            qty,
            unitCost: row.unitCost,
            lotCode: row.lotCode?.trim() || undefined,
            supplier: row.supplier?.trim() || undefined,
            expiresAt: row.expiresAt?.trim() || undefined,
            note: row.note?.trim() || 'Carga CSV de existencias',
          } as StockEntryDto,
          user,
        );
        result.imported += 1;
      } catch (err) {
        result.errors.push({
          row: line,
          sku,
          sede: sedeLabel,
          message: err instanceof Error ? err.message : 'Error desconocido',
        });
      }
    }

    return result;
  }

  // ─── Traslados entre sedes ─────────────────────────────────────────────────

  async transfer(dto: StockTransferDto, user: JwtUser) {
    if (dto.fromSedeId === dto.toSedeId) {
      throw new BadRequestException(
        'La sede de origen y destino deben ser distintas',
      );
    }
    // El usuario debe tener acceso a ambas sedes del traslado.
    assertSedeAccess(user, dto.fromSedeId);
    assertSedeAccess(user, dto.toSedeId);
    const product = await this.products.getOrFail(dto.productId);
    await this.sedes.findOrFail(dto.fromSedeId);
    await this.sedes.findOrFail(dto.toSedeId);
    const fromSedeId = dto.fromSedeId;
    const toSedeId = dto.toSedeId;
    // Misma forma (24 hex) que el id de grupo que siempre se guardó.
    const transferGroupId = randomBytes(12).toString('hex');

    return this.withTransaction(async (unidad) => {
      // 1. Salida en la sede de origen (FEFO).
      const { item: fromItem, portions } = await this.consume(
        product,
        fromSedeId,
        dto.qty,
        unidad,
      );
      await this.recordExits(
        'transfer_out',
        product,
        fromSedeId,
        fromItem,
        portions,
        unidad,
        { note: dto.note, user, transferGroupId },
      );

      // 2. Entrada en la sede destino, conservando lote y vencimiento.
      const toItem = await this.existencias.sumar(product.id, toSedeId, dto.qty, unidad);

      let balance = toItem.qty - dto.qty;
      for (const portion of portions) {
        let destLot: LoteData | undefined;
        if (portion.lot) {
          // Si en destino ya existe el mismo lote (código + vencimiento), se suma.
          destLot =
            (await this.lotes.sumarAExistente(
              {
                productoId: product.id,
                sedeId: toSedeId,
                lotCode: portion.lot.lotCode,
                expiresAt: portion.lot.expiresAt ?? null,
              },
              portion.qty,
              unidad,
            )) ?? undefined;
          if (!destLot) {
            destLot = await this.lotes.crear(
              {
                productId: product.id,
                sedeId: toSedeId,
                lotCode: portion.lot.lotCode,
                supplier: portion.lot.supplier,
                expiresAt: portion.lot.expiresAt,
                qty: portion.qty,
                initialQty: portion.qty,
                unitCost: portion.lot.unitCost,
                receivedAt: new Date(),
              },
              unidad,
            );
          }
        }
        balance += portion.qty;
        await this.movimientos.registrar(
          [
            {
              type: 'transfer_in' satisfies MovementType,
              productId: product.id,
              sedeId: toSedeId,
              lotId: destLot?.id,
              delta: portion.qty,
              balanceAfter: balance,
              unitCost: portion.lot?.unitCost,
              note: dto.note,
              transferGroupId,
              userId: user.userId,
              userEmail: user.email,
            },
          ],
          { unidad },
        );
      }

      return { fromItem, toItem, transferGroupId };
    });
  }

  // ─── Ventas (POS) ──────────────────────────────────────────────────────────

  /**
   * Descuenta del stock de la sede las líneas de una venta, consumiendo
   * lotes FEFO y registrando movimientos tipo 'sale'. Falla completa si
   * alguna línea no tiene stock suficiente.
   */
  async sell(
    sedeId: string,
    lines: SaleLineInput[],
    user: JwtUser,
  ): Promise<SoldLine[]> {
    return this.consumeLines('sale', sedeId, lines, user);
  }

  // ─── Consumo genérico ──────────────────────────────────────────────────────

  /**
   * Descuenta varias líneas del stock de una sede en una sola transacción,
   * consumiendo lotes FEFO y registrando movimientos del tipo indicado. Falla
   * completa si alguna línea no tiene stock suficiente.
   *
   * Es el primitivo que comparten la venta ('sale') y la producción
   * ('production_out'): quien transforma mercancía necesita exactamente el
   * mismo descuento por lotes que quien la vende, y devolver las porciones
   * consumidas es lo que permite costear el lote resultante con el costo REAL
   * de lo que entró, no con un promedio.
   */
  async consumeLines(
    type: MovementType,
    sedeId: string,
    lines: ConsumeLineInput[],
    user: JwtUser,
    meta: { note?: string; reason?: string } = {},
  ): Promise<ConsumedLine[]> {
    await this.sedes.findOrFail(sedeId);
    const sede = sedeId;
    const items = await Promise.all(
      lines.map(async (l) => ({
        product: await this.products.getOrFail(l.productId),
        qty: l.qty,
      })),
    );

    return this.withTransaction(async (unidad) => {
      const consumed: ConsumedLine[] = [];
      for (const { product, qty } of items) {
        const { item, portions } = await this.consume(
          product,
          sede,
          qty,
          unidad,
        );
        await this.recordExits(type, product, sede, item, portions, unidad, {
          user,
          note: meta.note,
          reason: meta.reason,
        });
        consumed.push({ product, portions });
      }
      return consumed;
    });
  }

  /**
   * Reversa el consumo de una venta anulada: devuelve cada componente al stock
   * de la sede, restaura los lotes consumidos y registra movimientos
   * 'sale_void'. Es idempotente por venta a nivel de negocio (el llamador marca
   * la venta como 'void' para no reversarla dos veces).
   */
  async reverseSale(
    sedeId: string,
    units: {
      productId: string;
      qty: number;
      consumedLots: { lotId?: string; qty: number; unitCost?: number }[];
    }[],
    user: JwtUser,
  ): Promise<void> {
    const sede = sedeId;
    // Cargar productos fuera de la transacción (falla claro si alguno ya no existe).
    const loaded = await Promise.all(
      units.map(async (u) => ({
        product: await this.products.getOrFail(u.productId),
        qty: u.qty,
        consumedLots: u.consumedLots,
      })),
    );

    await this.withTransaction(async (unidad) => {
      for (const { product, qty, consumedLots } of loaded) {
        const item = await this.existencias.sumar(product.id, sede, qty, unidad);

        // Reparte la devolución en las porciones de lote consumidas; si no había
        // lotes (producto sin trackLots), una sola porción por el total.
        const portions =
          consumedLots.length > 0
            ? consumedLots
            : [{ qty, unitCost: undefined }];
        let balance = item.qty - qty; // saldo antes de la devolución
        for (const portion of portions) {
          if (portion.lotId) {
            await this.lotes.devolver(portion.lotId, portion.qty, unidad);
          }
          balance += portion.qty;
          await this.movimientos.registrar(
            [
              {
                type: 'sale_void' satisfies MovementType,
                productId: product.id,
                sedeId: sede,
                lotId: portion.lotId,
                delta: portion.qty,
                balanceAfter: balance,
                unitCost: portion.unitCost,
                note: 'Anulación de venta',
                userId: user.userId,
                userEmail: user.email,
              },
            ],
            { unidad },
          );
        }
      }
    });
  }

  /**
   * Elimina definitivamente un producto junto con sus existencias, lotes y
   * movimientos de kardex en todas las sedes.
   */
  async removeProduct(productId: string) {
    const product = await this.products.getOrFail(productId);
    // Se anota antes de borrar la ficha: después ya no habría de dónde sacar la
    // ruta y el archivo se quedaría para siempre en el store, pagándose.
    const imagePathname = product.imagePathname;
    const result = await this.withTransaction(async (unidad) => {
      await this.movimientos.eliminarDeProducto(product.id, unidad);
      await this.lotes.eliminarDeProducto(product.id, unidad);
      await this.existencias.eliminarDeProducto(product.id, unidad);
      await this.productos.eliminar(product.id, unidad);
      return { ok: true };
    });
    // Retira también su vendible automático del POS (fuera de la transacción:
    // el catálogo no participa del arrastre de inventario).
    await this.products.syncCatalogRemoved(product.id);
    // Y su foto. Va después de borrar: si esto falla queda un archivo huérfano,
    // no un producto que no se pudo eliminar.
    if (imagePathname) await this.products.removeStoredImage(imagePathname);
    return result;
  }

  // ─── Consultas ─────────────────────────────────────────────────────────────

  /**
   * Existencia de un producto en una sede (0 si nunca ha tenido).
   *
   * Sirve para comprobar disponibilidad ANTES de empezar una operación de
   * varias líneas: `consume` también protege, pero lo hace a mitad de camino y
   * en un Mongo sin réplicas eso deja la operación a medias. Es una lectura
   * orientativa —entre la consulta y el descuento cabe otra venta—, así que no
   * sustituye al decremento condicional, solo evita el caso común.
   */
  async availableQty(productId: string, sedeId: string): Promise<number> {
    const item = await this.existencias.buscar(productId, sedeId);
    return item?.qty ?? 0;
  }

  /**
   * Existencias de varios productos de una vez, como mapa `productId -> qty`.
   *
   * Una sola agregación en vez de N lecturas: quien pinta un tablero de
   * terminados necesita el stock de todos a la vez, y hacerlo producto a
   * producto convierte una pantalla en una tormenta de consultas.
   */
  async qtyByProduct(
    productIds: string[],
    sedeId?: string,
    restrict?: string[] | null,
  ): Promise<Map<string, number>> {
    return this.existencias.sumarPorProducto(productIds, {
      sedeId,
      restringirA: restrict,
    });
  }

  /** Existencias consolidadas (opcionalmente filtradas por sede). */
  async stock(sedeId?: string, restrict?: string[] | null) {
    const filtro = { sedeId, restringirA: restrict };
    const items = await this.existencias.listar(filtro);

    // Lo que antes resolvía `populate`: producto (con su categoría) y sede.
    const productos = await this.productosPorId(items.map((i) => i.productId));
    const sedes = await this.sedesPorId();

    // Resumen de lotes vigentes por producto+sede para vencimientos y valor.
    // `value` = Σ (qty × unitCost) del lote: costo real de lo que hay en bodega.
    const lotSummary = await this.lotes.resumenPorProductoYSede(filtro);
    const summaryMap = new Map(
      lotSummary.map((s) => [`${s.productId}:${s.sedeId}`, s]),
    );

    return (
      items
        // Descarta referencias huérfanas (producto o sede borrados físicamente).
        .filter((item) => productos.has(item.productId) && sedes.has(item.sedeId))
        .map((item) => {
          const product = productos.get(item.productId)!;
          const key = `${item.productId}:${item.sedeId}`;
          const summary = summaryMap.get(key);
          // Valor a costo real: si hay lotes, suma su (qty × unitCost); si el
          // producto no maneja lotes, se aproxima con qty × costo del producto.
          const value = summary
            ? summary.value
            : item.qty * (product.cost ?? 0);
          return {
            id: item.id,
            product,
            sede: sedes.get(item.sedeId)!,
            qty: item.qty,
            minStock: item.minStock ?? product.minStock ?? 0,
            lotCount: summary?.lotCount ?? 0,
            nextExpiresAt: summary?.nextExpiresAt ?? null,
            value,
          };
        })
    );
  }

  /** Lotes vigentes de un producto (FEFO). */
  async lots(productId: string, sedeId?: string, restrict?: string[] | null) {
    if (!esIdValido(productId)) {
      throw new NotFoundException('Producto no encontrado');
    }
    const lots = await this.lotes.listarVigentes({
      productoId: productId,
      sedeId,
      restringirA: restrict,
    });
    const sedes = await this.sedesPorId();
    return this.sortFefo(lots).map((l) => ({
      ...l,
      sedeId: sedes.get(l.sedeId) ?? null,
    }));
  }

  /**
   * Todos los lotes abiertos, para la pestaña "Lotes" del inventario.
   *
   * `lots()` responde a "qué lotes tiene ESTE producto en ESTA sede", que es
   * lo que hace falta al desplegar una fila de existencias. Esta responde a la
   * otra pregunta, la que se hace de mañana al abrir: "¿qué tengo por vencer o
   * ya vencido, en cualquier producto?". Sin ella había que ir producto por
   * producto desplegando filas.
   *
   * `status` filtra por vencimiento: `expired` lo ya vencido, `expiring` lo que
   * vence dentro de `days` días, `ok` el resto (incluido lo que no caduca).
   * El orden es siempre FEFO: lo que primero vence, primero se ve.
   */
  async allLots(query: {
    sedeId?: string;
    productId?: string;
    status?: EstadoVencimiento;
    days?: number;
    restrict?: string[] | null;
  }) {
    const days = query.days && query.days > 0 ? query.days : 30;
    const now = new Date();
    const limitDate = new Date();
    limitDate.setDate(limitDate.getDate() + days);

    const lots = await this.lotes.listarPorEstado({
      sedeId: query.sedeId,
      restringirA: query.restrict,
      productoId: query.productId,
      estado: query.status,
      ahora: now,
      limite: limitDate,
      tope: 500,
    });
    const productos = await this.productosPorId(lots.map((l) => l.productId));
    const sedes = await this.sedesPorId();

    return {
      days,
      rows: this.sortFefo(lots).map((l) => ({
        ...l,
        productId: this.refProducto(
          productos.get(l.productId),
          ['sku', 'name', 'unit', 'trackLots', 'perishable', 'imageUrl'],
        ),
        sedeId: sedes.get(l.sedeId) ?? null,
      })),
    };
  }

  /** Kardex paginado. */
  async movements(query: {
    sedeId?: string;
    productId?: string;
    type?: string;
    page?: number;
    limit?: number;
    restrict?: string[] | null;
  }) {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const page = Math.max(query.page ?? 1, 1);

    const { total, rows: movimientos } = await this.movimientos.listarPaginado(
      {
        sedeId: query.sedeId,
        restringirA: query.restrict,
        productoId: query.productId,
        type: query.type,
      },
      page,
      limit,
    );
    const productos = await this.productosPorId(movimientos.map((m) => m.productId));
    const sedes = await this.sedesPorId();
    const lotes = new Map(
      (
        await this.lotes.buscarPorIds(
          movimientos.map((m) => m.lotId).filter((id): id is string => !!id),
        )
      ).map((l) => [l.id, l]),
    );

    const rows = movimientos.map((m) => ({
      ...m,
      productId: this.refProducto(productos.get(m.productId), ['sku', 'name', 'unit']),
      sedeId: sedes.get(m.sedeId) ?? null,
      ...(m.lotId
        ? {
            lotId: lotes.has(m.lotId)
              ? proyectar(lotes.get(m.lotId)!, ['lotCode', 'expiresAt'])
              : null,
          }
        : {}),
    }));

    return { total, page, limit, rows };
  }

  /**
   * Reporte de merma: qué se botó, por qué y cuánto costó.
   *
   * La merma es la plata que se pierde sin que nadie la vea salir. Cada baja
   * queda en el kárdex desde siempre, pero una a una no dice nada: lo que
   * revela el problema es el acumulado —"el mes pasado se botaron $340.000 de
   * leche por vencimiento"— y eso hasta ahora tocaba armarlo a mano.
   *
   * Se cuentan los movimientos de tipo `waste`, que son los que el inventario
   * registra cuando la razón es daño, vencimiento o merma de proceso. Un ajuste
   * por conteo NO es merma: es una corrección de lo que el sistema creía, y
   * mezclarlo escondería el problema de verdad detrás del ruido del inventario.
   *
   * El costo sale del `unitCost` que el movimiento guardó, que es el del lote
   * que salió. No se recalcula con el costo de hoy: lo que se perdió se perdió
   * al precio al que se había comprado.
   */
  async wasteReport(query: {
    sedeId?: string;
    from?: string;
    to?: string;
    restrict?: string[] | null;
  }) {
    // El `to` es inclusivo: quien escribe "hasta el 30" espera que el 30 entre.
    const movimientos = await this.movimientos.listarMermas({
      sedeId: query.sedeId,
      restringirA: query.restrict,
      desde: query.from ? new Date(`${query.from}T00:00:00`) : undefined,
      hasta: query.to ? new Date(`${query.to}T23:59:59.999`) : undefined,
      tope: 5000,
    });
    const productos = await this.productosPorId(movimientos.map((m) => m.productId));

    type Fila = {
      productId: string;
      sku: string;
      name: string;
      unit: string;
      qty: number;
      value: number;
      /** Cuánto se fue por cada razón, para saber dónde atacar. */
      byReason: Record<string, { qty: number; value: number }>;
    };

    const porProducto = new Map<string, Fila>();
    const porRazon: Record<string, { qty: number; value: number }> = {};
    let totalQty = 0;
    let totalValue = 0;

    for (const m of movimientos) {
      const product = productos.get(m.productId);
      if (!product) continue; // producto borrado: no se puede reportar

      // El `delta` de una salida es negativo; la merma se lee en positivo.
      const qty = Math.abs(m.delta);
      const value = cop(qty * (m.unitCost ?? 0));
      const razon = m.reason ?? 'otro';
      const key = product.id;

      const fila = porProducto.get(key) ?? {
        productId: key,
        sku: product.sku ?? '',
        name: product.name ?? 'Producto eliminado',
        unit: product.unit ?? 'und',
        qty: 0,
        value: 0,
        byReason: {},
      };
      fila.qty += qty;
      fila.value += value;
      fila.byReason[razon] = {
        qty: (fila.byReason[razon]?.qty ?? 0) + qty,
        value: (fila.byReason[razon]?.value ?? 0) + value,
      };
      porProducto.set(key, fila);

      porRazon[razon] = {
        qty: (porRazon[razon]?.qty ?? 0) + qty,
        value: (porRazon[razon]?.value ?? 0) + value,
      };
      totalQty += qty;
      totalValue += value;
    }

    return {
      from: query.from ?? null,
      to: query.to ?? null,
      totalQty,
      totalValue,
      byReason: porRazon,
      // De mayor a menor plata perdida: lo primero que hay que mirar es lo que
      // más cuesta, no lo que más veces pasó.
      rows: [...porProducto.values()].sort((a, b) => b.value - a.value),
      movements: movimientos.length,
    };
  }

  /** Alertas: stock bajo + lotes vencidos o por vencer. */
  async alerts(sedeId?: string, days = 7, restrict?: string[] | null) {
    const limitDate = new Date();
    limitDate.setDate(limitDate.getDate() + days);
    const [stock, vencen] = await Promise.all([
      this.stock(sedeId, restrict),
      this.lotes.listarQueVencenAntesDe({
        sedeId,
        restringirA: restrict,
        limite: limitDate,
      }),
    ]);
    const productos = await this.productosPorId(vencen.map((l) => l.productId));
    const sedes = await this.sedesPorId();
    const expiringLots = vencen.map((l) => ({
      ...l,
      productId: this.refProducto(productos.get(l.productId), ['sku', 'name', 'unit', 'perishable']),
      sedeId: sedes.get(l.sedeId) ?? null,
    }));

    const now = new Date();
    const lowStock = stock.filter(
      (s) => s.minStock > 0 && s.qty <= s.minStock && s.product.active,
    );
    const expired = expiringLots.filter((l) => l.expiresAt! < now);
    const expiringSoon = expiringLots.filter((l) => l.expiresAt! >= now);

    return { lowStock, expired, expiringSoon, days };
  }

  // ─── Helpers ───────────────────────────────────────────────────────────────

  /** Fichas por id, con su categoría resuelta (lo que antes hacía `populate`). */
  private async productosPorId(ids: string[]): Promise<Map<string, ProductoListado>> {
    const unicos = [...new Set(ids)];
    const fichas = await this.productos.buscarPorIds(unicos);
    const conCategoria = await this.products.withCategory(fichas);
    return new Map(conCategoria.map((p) => [p.id, p]));
  }

  /** Sedes por id, con la forma mínima con que se muestran dentro de otra fila. */
  private async sedesPorId(): Promise<Map<string, SedeRef>> {
    const todas = await this.sedes.list();
    return new Map(
      todas.map((s) => [s.id, { _id: s.id, code: s.code, name: s.name }]),
    );
  }

  /** El producto reducido a `campos` (más su `_id`), o `null` si ya no existe. */
  private refProducto(
    product: ProductoListado | undefined,
    campos: readonly (keyof ProductoListado)[],
  ): Record<string, unknown> | null {
    return product ? proyectar(product, campos) : null;
  }

  private generateLotCode(prefix = 'L'): string {
    const now = new Date();
    const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `${prefix}-${ymd}-${rand}`;
  }

  /** Orden FEFO: primero lo que vence primero; sin vencimiento, al final. */
  private sortFefo<T extends { expiresAt?: Date | null; receivedAt: Date }>(
    lots: T[],
  ): T[] {
    return [...lots].sort((a, b) => {
      if (a.expiresAt && b.expiresAt) {
        return a.expiresAt.getTime() - b.expiresAt.getTime();
      }
      if (a.expiresAt) return -1;
      if (b.expiresAt) return 1;
      return a.receivedAt.getTime() - b.receivedAt.getTime();
    });
  }

  /**
   * Descuenta `qty` del stock de la sede. Si el producto controla lotes,
   * consume FEFO (o el lote indicado) y devuelve las porciones usadas.
   */
  private async consume(
    product: ProductoData,
    sedeId: string,
    qty: number,
    unidad: UnidadDeTrabajo | undefined,
    lotId?: string,
  ): Promise<{ item: ExistenciaData; portions: ConsumedPortion[] }> {
    // Decremento condicional: falla si no hay stock suficiente (protege
    // también frente a operaciones concurrentes).
    const item = await this.existencias.descontarSiHay(product.id, sedeId, qty, unidad);
    if (!item) {
      const current = await this.existencias.buscar(product.id, sedeId, unidad);
      throw new BadRequestException(
        `Stock insuficiente de ${product.name}: hay ${current?.qty ?? 0} y se requieren ${qty}`,
      );
    }

    if (!product.trackLots) {
      return { item, portions: [{ qty }] };
    }

    let candidates: LoteData[];
    if (lotId) {
      const lot = await this.lotes.buscarDeProductoEnSede(lotId, product.id, sedeId, unidad);
      if (!lot) throw new NotFoundException('Lote no encontrado');
      candidates = [lot];
    } else {
      const open = await this.lotes.listarAbiertos(product.id, sedeId, unidad);
      candidates = this.sortFefo(open);
    }

    const portions: ConsumedPortion[] = [];
    let remaining = qty;
    for (const lot of candidates) {
      if (remaining <= 0) break;
      const take = Math.min(lot.qty, remaining);
      if (take <= 0) continue;
      const restante = lot.qty - take;
      await this.lotes.fijarCantidad(lot.id, restante, unidad);
      portions.push({ lot: { ...lot, qty: restante }, qty: take });
      remaining -= take;
    }
    if (remaining > 0) {
      throw new BadRequestException(
        `Los lotes de ${product.name} no cubren la cantidad solicitada (faltan ${remaining}); revisa el inventario por lotes`,
      );
    }
    return { item, portions };
  }

  /** Registra los movimientos de salida (uno por lote consumido). */
  private async recordExits(
    type: MovementType,
    product: ProductoData,
    sedeId: string,
    item: ExistenciaData,
    portions: ConsumedPortion[],
    unidad: UnidadDeTrabajo | undefined,
    meta: {
      reason?: string;
      note?: string;
      transferGroupId?: string;
      user: JwtUser;
    },
  ): Promise<MovimientoData[]> {
    const totalOut = portions.reduce((sum, p) => sum + p.qty, 0);
    let balance = item.qty + totalOut; // saldo antes de la salida
    const movements: MovimientoData[] = [];
    for (const portion of portions) {
      balance -= portion.qty;
      const created = await this.movimientos.registrar(
        [
          {
            type,
            productId: product.id,
            sedeId,
            lotId: portion.lot?.id,
            delta: -portion.qty,
            balanceAfter: balance,
            unitCost: portion.lot?.unitCost,
            reason: meta.reason,
            note: meta.note,
            transferGroupId: meta.transferGroupId,
            userId: meta.user.userId,
            userEmail: meta.user.email,
          },
        ],
        { unidad },
      );
      movements.push(...created);
    }
    return movements;
  }
}
