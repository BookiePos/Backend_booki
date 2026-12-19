import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  LOTE_REPOSITORY,
  type LoteRepository,
} from '../../inventory/domain/repositories/lote.repository';
import {
  MOVIMIENTO_REPOSITORY,
  type MovimientoRepository,
} from '../../inventory/domain/repositories/movimiento.repository';
import {
  PRODUCTO_REPOSITORY,
  type ProductoRepository,
} from '../../inventory/domain/repositories/producto.repository';
import {
  VENTA_REPOSITORY,
  type VentaRepository,
} from '../../sales/domain/repositories/venta.repository';
import {
  ORDEN_PRODUCCION_REPOSITORY,
  type OrdenProduccionRepository,
} from '../../production/domain/repositories/orden-produccion.repository';
import { orderNumberFromNote } from '../../production/domain/production.constants';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { allowedSedeIds } from '../../core-auth/domain/sede-access';

/** A quién le llegó: lo que la venta guardó del cliente. */
export interface TraceCustomer {
  name?: string;
  idNumber?: string;
  phone?: string;
  email?: string;
}

export interface TraceSale {
  saleId: string;
  saleNumber: string;
  date: string;
  status: string;
  /** Unidades de ESTE lote que salieron en esa venta. */
  qty: number;
  customer: TraceCustomer | null;
}

export interface TraceLotNode {
  lotId: string;
  lotCode: string;
  productId: string;
  productName: string;
  expiresAt: string | null;
  receivedAt: string;
  initialQty: number;
  remainingQty: number;
  supplier: string | null;
  /** Ventas que se llevaron parte de este lote. */
  sales: TraceSale[];
  /** Órdenes de producción que lo consumieron, con lo que salió de ellas. */
  producedInto: TraceProductionNode[];
}

export interface TraceProductionNode {
  orderId: string;
  number: string;
  date: string;
  productName: string;
  producedQty: number;
  /** Lotes del terminado que salió, ya rastreados a su vez. */
  outputs: TraceLotNode[];
}

export interface TraceResult extends TraceLotNode {
  /** Cuántas unidades del lote se alcanzaron a vender, sumando la cadena. */
  soldQty: number;
  /** Clientes distintos que la recibieron, por documento o por nombre. */
  customers: TraceCustomer[];
  /** Si la cadena se cortó por el tope de saltos (ver `MAX_DEPTH`). */
  truncated: boolean;
}

/**
 * Tope de saltos por producción.
 *
 * Harina → masa → galleta son dos saltos, y es la cadena más larga que se ve en
 * la práctica. El tope está para que una receta que se refiera a sí misma por
 * error no deje la consulta dando vueltas; si se alcanza, se avisa en vez de
 * devolver una respuesta incompleta como si fuera completa.
 */
const MAX_DEPTH = 3;

/**
 * Trazabilidad hacia adelante: "el lote L-2409 salió malo, ¿a dónde se fue?".
 *
 * Es la pregunta que hace el INVIMA y la que hay que poder responder en una
 * hora, no en una tarde. Todo el dato ya estaba guardado y repartido en tres
 * sitios; esto solo lo junta:
 *
 * - Cada venta anotó de qué lotes descontó (`components.consumedLots`).
 * - Cada consumo de producción dejó su movimiento en el kárdex con el número
 *   de la orden en la nota.
 * - Cada orden terminada ingresó su terminado con su propio lote.
 *
 * Así que de un lote de harina se llega a las tandas donde entró, de ahí a los
 * lotes de galleta que salieron, y de ahí a las ventas y a sus clientes.
 *
 * No escribe nada: es solo lectura.
 */
@Injectable()
export class TraceabilityService {
  constructor(
    @Inject(LOTE_REPOSITORY) private readonly lotes: LoteRepository,
    @Inject(MOVIMIENTO_REPOSITORY) private readonly movimientos: MovimientoRepository,
    @Inject(PRODUCTO_REPOSITORY) private readonly productos: ProductoRepository,
    @Inject(VENTA_REPOSITORY) private readonly ventas: VentaRepository,
    @Inject(ORDEN_PRODUCCION_REPOSITORY) private readonly ordenes: OrdenProduccionRepository,
  ) {}

  /**
   * Busca lotes por código para poder escribir "L-2409" y encontrarlo.
   *
   * El código no es único entre productos —dos proveedores pueden usar la
   * misma numeración— así que puede devolver varios y quien pregunta elige.
   */
  async findLots(code: string, user: JwtUser) {
    // Texto literal, no un patrón: el repositorio lo escapa (sin escapar,
    // `(a+)+$` era una regex con backtracking catastrófico y `(` daba un 500).
    const texto = String(code ?? '').trim().slice(0, 64);
    if (!texto) return [];
    const lotes = await this.lotes.buscarPorCodigo(texto, allowedSedeIds(user), 50);
    const nombres = await this.productNames(lotes.map((l) => l.productId));
    return lotes.map((l) => ({
      lotId: l.id,
      lotCode: l.lotCode,
      productId: l.productId,
      productName: nombres.get(l.productId) ?? 'Producto eliminado',
      expiresAt: l.expiresAt ? l.expiresAt.toISOString() : null,
      receivedAt: l.receivedAt.toISOString(),
      remainingQty: l.qty,
      supplier: l.supplier ?? null,
    }));
  }

  private async productNames(ids: string[]): Promise<Map<string, string>> {
    const unicos = [...new Set(ids)];
    if (unicos.length === 0) return new Map();
    const docs = await this.productos.buscarPorIds(unicos);
    return new Map(docs.map((d) => [d.id, d.name]));
  }

  /** Rastrea un lote y todo lo que salió de él. */
  async traceLot(lotId: string, user: JwtUser): Promise<TraceResult> {
    const truncado = { valor: false };
    const visitados = new Set<string>();
    const raiz = await this.buildNode(lotId, user, 0, visitados, truncado);
    if (!raiz) throw new NotFoundException('Lote no encontrado');

    // El resumen se arma recorriendo el árbol entero: lo que importa no es lo
    // que salió en el primer salto, sino a cuánta gente le llegó al final.
    const ventas: TraceSale[] = [];
    const recorrer = (nodo: TraceLotNode) => {
      ventas.push(...nodo.sales);
      for (const p of nodo.producedInto) p.outputs.forEach(recorrer);
    };
    recorrer(raiz);

    const porCliente = new Map<string, TraceCustomer>();
    for (const v of ventas) {
      if (!v.customer) continue;
      // Un cliente de mostrador no deja documento: se agrupa por nombre para
      // no contar tres veces a la misma persona, y si no hay ni nombre se
      // cuenta aparte porque de verdad no se sabe quién fue.
      const clave =
        v.customer.idNumber?.trim() ||
        v.customer.name?.trim().toLowerCase() ||
        `anonimo:${v.saleId}`;
      if (!porCliente.has(clave)) porCliente.set(clave, v.customer);
    }

    return {
      ...raiz,
      soldQty: ventas.reduce((s, v) => s + v.qty, 0),
      customers: [...porCliente.values()],
      truncated: truncado.valor,
    };
  }

  private async buildNode(
    lotId: string,
    user: JwtUser,
    depth: number,
    visitados: Set<string>,
    truncado: { valor: boolean },
  ): Promise<TraceLotNode | null> {
    if (visitados.has(lotId)) return null;
    visitados.add(lotId);

    const [lot] = await this.lotes.buscarPorIds([lotId]);
    if (!lot) return null;
    const nombres = await this.productNames([lot.productId]);

    const nodo: TraceLotNode = {
      lotId,
      lotCode: lot.lotCode,
      productId: lot.productId,
      productName: nombres.get(lot.productId) ?? 'Producto eliminado',
      expiresAt: lot.expiresAt ? lot.expiresAt.toISOString() : null,
      receivedAt: lot.receivedAt.toISOString(),
      initialQty: lot.initialQty,
      remainingQty: lot.qty,
      supplier: lot.supplier ?? null,
      sales: await this.salesOfLot(lotId, user),
      producedInto: [],
    };

    if (depth >= MAX_DEPTH) {
      truncado.valor = true;
      return nodo;
    }
    nodo.producedInto = await this.productionFromLot(
      lotId,
      user,
      depth,
      visitados,
      truncado,
    );
    return nodo;
  }

  /** Ventas que descontaron de este lote, con lo que se llevaron. */
  private async salesOfLot(lotId: string, user: JwtUser): Promise<TraceSale[]> {
    const ventas = await this.ventas.listarQueConsumieronLote(lotId, allowedSedeIds(user), 500);

    return ventas.map((v) => {
      // Cuánto de ESTE lote salió en esta venta: puede haber descontado de
      // varios a la vez (FEFO reparte cuando un lote no alcanza).
      let qty = 0;
      for (const c of v.components ?? []) {
        for (const cl of c.consumedLots ?? []) {
          if (cl.lotId?.toString() === lotId) qty += cl.qty;
        }
      }
      const cliente = v.customer as TraceCustomer | undefined;
      return {
        saleId: v.id,
        saleNumber: v.saleNumber,
        date: (v.createdAt ?? new Date()).toISOString(),
        status: v.status,
        qty,
        customer:
          cliente && (cliente.name || cliente.idNumber || cliente.phone)
            ? cliente
            : null,
      };
    });
  }

  /**
   * Órdenes de producción que consumieron el lote, y qué salió de ellas.
   *
   * El enlace es la nota que producción deja en el kárdex con el número de la
   * orden (`productionNote`). El terminado se busca por el `lotCode` que la
   * orden registró, que es el lote que entró al cerrarla.
   */
  private async productionFromLot(
    lotId: string,
    user: JwtUser,
    depth: number,
    visitados: Set<string>,
    truncado: { valor: boolean },
  ): Promise<TraceProductionNode[]> {
    const notas = await this.movimientos.notasDeSalidasDeProduccion(lotId);

    const numeros = [
      ...new Set(
        notas
          .map((nota) => orderNumberFromNote(nota))
          .filter((n): n is string => Boolean(n)),
      ),
    ];
    if (numeros.length === 0) return [];

    const ordenes = await this.ordenes.buscarPorNumeros(numeros);

    const nodos: TraceProductionNode[] = [];
    for (const orden of ordenes) {
      const outputs: TraceLotNode[] = [];
      if (orden.lotCode) {
        const producidos = await this.lotes.buscarDeProductoPorCodigo(
          orden.productId,
          orden.lotCode,
        );
        for (const p of producidos) {
          const hijo = await this.buildNode(
            p.id,
            user,
            depth + 1,
            visitados,
            truncado,
          );
          if (hijo) outputs.push(hijo);
        }
      }
      nodos.push({
        orderId: orden.id,
        number: orden.number,
        date: orden.date,
        productName: orden.productName,
        producedQty: orden.producedQty,
        outputs,
      });
    }
    return nodos;
  }
}
