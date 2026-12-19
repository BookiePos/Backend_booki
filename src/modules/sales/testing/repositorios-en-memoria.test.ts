import { vi } from 'vitest';
import type { CuentaData } from '../domain/cuenta';
import type { DevolucionData } from '../domain/devolucion';
import type { LiquidacionPlataformaData } from '../domain/liquidacion-plataforma';
import type { NotaSinReferenciaData } from '../domain/nota-sin-referencia';
import type {
  ConflictoOfflineData,
  ReclamoOfflineData,
  ReservaOfflineData,
} from '../domain/offline-registros';
import type { PlatformCode } from '../domain/platform-orders';
import type { ContadorRepository } from '../domain/repositories/contador.repository';
import type { ConflictoOfflineRepository } from '../domain/repositories/conflicto-offline.repository';
import type { CuentaRepository } from '../domain/repositories/cuenta.repository';
import type { DevolucionRepository } from '../domain/repositories/devolucion.repository';
import { ClaveDuplicadaError } from '../domain/repositories/errores';
import type { LiquidacionPlataformaRepository } from '../domain/repositories/liquidacion-plataforma.repository';
import type { NotaSinReferenciaRepository } from '../domain/repositories/nota-sin-referencia.repository';
import type { ReclamoOfflineRepository } from '../domain/repositories/reclamo-offline.repository';
import type { ReservaOfflineRepository } from '../domain/repositories/reserva-offline.repository';
import type {
  SaldoFavorClienteRepository,
  SaldoFavorMovimientoRepository,
} from '../domain/repositories/saldo-favor.repository';
import type { VentaRepository } from '../domain/repositories/venta.repository';
import type { SaldoFavorClienteData, SaldoFavorMovimientoData } from '../domain/saldo-favor-registros';
import type { VentaData } from '../domain/venta';
import { ESTADOS_ABIERTOS } from '../domain/sale-return';

/**
 * Repositorios en memoria para las pruebas de servicio. Aplican las mismas
 * reglas observables que los de Mongo (unicidad, condiciones de los candados)
 * y llevan `vi.fn` para poder espiar las llamadas. Cada fábrica deja la
 * lista de filas en `filas` para sembrar y leer el estado.
 */
let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

const conIds = <T extends object>(datos: T, id = nuevoIdDePrueba()) =>
  ({ ...datos, id, _id: id, createdAt: new Date(), updatedAt: new Date() }) as T & { id: string; _id: string };

/** Aplica los cambios como `$set`/`$unset`: una llave en `undefined` quita el campo. */
function aplicar<T extends object>(fila: T, cambios: object): void {
  for (const [k, v] of Object.entries(cambios)) {
    if (v === undefined) delete (fila as Record<string, unknown>)[k];
    else (fila as Record<string, unknown>)[k] = v;
  }
}

// ── Contadores ───────────────────────────────────────────────────────────────

export function contadoresEnMemoria(inicial: Record<string, number> = {}) {
  const valores = new Map<string, number>(Object.entries(inicial));
  const repo = {
    valores,
    siguiente: vi.fn(async (clave: string, incremento = 1) => {
      const n = (valores.get(clave) ?? 0) + incremento;
      valores.set(clave, n);
      return n;
    }),
    crearSiNoExiste: vi.fn(async (clave: string, valor: number) => {
      if (valores.has(clave)) return false;
      valores.set(clave, valor);
      return true;
    }),
    retomarSiMenorQue: vi.fn(async (clave: string, limite: number, valor: number) => {
      const actual = valores.get(clave);
      if (actual === undefined || actual >= limite) return false;
      valores.set(clave, valor);
      return true;
    }),
    eliminar: vi.fn(async (clave: string) => {
      valores.delete(clave);
    }),
  };
  return repo satisfies ContadorRepository & { valores: Map<string, number> };
}

// ── Cuentas ──────────────────────────────────────────────────────────────────

export function cuentaDePrueba(campos: Partial<CuentaData> = {}): CuentaData {
  const id = campos.id ?? nuevoIdDePrueba();
  return {
    id,
    _id: id,
    orderNumber: 'A-C-000001',
    sedeId: nuevoIdDePrueba(),
    status: 'open',
    lines: [],
    openedById: 'u1',
    openedByEmail: 'caja@x.co',
    saleIds: [],
    paymentSeq: 0,
    ...campos,
  };
}

export function cuentasEnMemoria(inicial: CuentaData[] = []) {
  const filas: CuentaData[] = [...inicial];
  const repo = {
    filas,
    crear: vi.fn(async (datos: Parameters<CuentaRepository['crear']>[0]) => {
      if (filas.some((f) => f.sedeId === datos.sedeId && f.orderNumber === datos.orderNumber)) {
        throw new ClaveDuplicadaError('numero_de_cuenta');
      }
      const fila = cuentaDePrueba({ lines: [], ...datos } as Partial<CuentaData>);
      filas.push(fila);
      return { ...fila };
    }),
    buscarPorId: vi.fn(async (id: string) => {
      const f = filas.find((x) => x.id === id);
      return f ? { ...f, lines: f.lines.map((l) => ({ ...l })) } : null;
    }),
    listarPorSede: vi.fn(async (sedeId: string, status: string) =>
      filas.filter((f) => f.sedeId === sedeId && f.status === status).map((f) => ({ ...f })),
    ),
    actualizar: vi.fn(async (id: string, cambios: object) => {
      const f = filas.find((x) => x.id === id);
      if (!f) return null;
      aplicar(f, cambios);
      return { ...f };
    }),
    tomarCobro: vi.fn(async (id: string, seq: number, pagado: readonly number[], cierreEn?: Date) => {
      const f = filas.find((x) => x.id === id && x.status === 'open' && (x.paymentSeq ?? 0) === seq);
      if (!f) return null;
      f.paymentSeq = seq + 1;
      pagado.forEach((q, i) => {
        f.lines[i]!.paidQty = q;
      });
      if (cierreEn) {
        f.status = 'closed';
        f.closedAt = cierreEn;
      }
      return { ...f };
    }),
    devolverCobro: vi.fn(async (id: string, antes: readonly number[]) => {
      const f = filas.find((x) => x.id === id);
      if (!f) return;
      antes.forEach((q, i) => {
        f.lines[i]!.paidQty = q;
      });
      f.status = 'open';
      delete f.closedAt;
    }),
    enlazarVenta: vi.fn(async (id: string, ventaId: string) => {
      const f = filas.find((x) => x.id === id);
      if (!f) return;
      f.saleId = ventaId;
      f.saleIds = [...(f.saleIds ?? []), ventaId];
    }),
  };
  return repo satisfies CuentaRepository & { filas: CuentaData[] };
}

// ── Modo sin conexión ────────────────────────────────────────────────────────

export function reservasEnMemoria(inicial: ReservaOfflineData[] = []) {
  const filas: ReservaOfflineData[] = [...inicial];
  const repo = {
    filas,
    crear: vi.fn(async (datos: Omit<ReservaOfflineData, 'id' | '_id'>) => {
      const fila = conIds(datos) as ReservaOfflineData;
      filas.push(fila);
      return { ...fila };
    }),
    buscar: vi.fn(async (id: string, sedeId: string) => filas.find((f) => f.id === id && f.sedeId === sedeId) ?? null),
    listarDeSede: vi.fn(async (sedeId: string, limite: number) =>
      filas
        .filter((f) => f.sedeId === sedeId)
        .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
        .slice(0, limite),
    ),
  };
  return repo satisfies ReservaOfflineRepository & { filas: ReservaOfflineData[] };
}

export function reclamosEnMemoria(inicial: ReclamoOfflineData[] = []) {
  const filas: ReclamoOfflineData[] = [...inicial];
  const repo = {
    filas,
    tomar: vi.fn(
      async (datos: Pick<ReclamoOfflineData, 'id' | 'sedeId' | 'saleNumber' | 'reservationId' | 'userId'>) => {
        if (filas.some((f) => f.sedeId === datos.sedeId && f.saleNumber === datos.saleNumber)) {
          throw new ClaveDuplicadaError('candado_offline_numero');
        }
        if (filas.some((f) => f.id === datos.id)) throw new ClaveDuplicadaError('candado_offline_uuid');
        filas.push({ ...datos, _id: datos.id, status: 'processing', createdAt: new Date() });
      },
    ),
    buscarPorId: vi.fn(async (id: string) => filas.find((f) => f.id === id) ?? null),
    listarHechosDeReservas: vi.fn(async (ids: readonly string[]) =>
      filas.filter((f) => f.status === 'done' && ids.includes(f.reservationId)),
    ),
    marcarHecho: vi.fn(async (id: string, ventaId: string) => {
      const f = filas.find((x) => x.id === id);
      if (f) Object.assign(f, { status: 'done', saleId: ventaId });
    }),
    soltarEnProceso: vi.fn(async (id: string) => {
      const i = filas.findIndex((x) => x.id === id && x.status === 'processing');
      if (i >= 0) filas.splice(i, 1);
    }),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((x) => x.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
  };
  return repo satisfies ReclamoOfflineRepository & { filas: ReclamoOfflineData[] };
}

export function conflictosEnMemoria(inicial: ConflictoOfflineData[] = []) {
  const filas: ConflictoOfflineData[] = [...inicial];
  const repo = {
    filas,
    buscarPorId: vi.fn(async (id: string) => filas.find((f) => f.id === id) ?? null),
    buscarAbierto: vi.fn(async (id: string) => filas.find((f) => f.id === id && f.status === 'abierto') ?? null),
    listarAbiertos: vi.fn(async (sedeId: string, limite: number) =>
      filas.filter((f) => f.sedeId === sedeId && f.status === 'abierto').slice(0, limite),
    ),
    guardarAbierto: vi.fn(async (id: string, datos: object) => {
      const f = filas.find((x) => x.id === id);
      if (f) Object.assign(f, datos, { status: 'abierto' });
      else filas.push({ ...(datos as ConflictoOfflineData), id, _id: id, status: 'abierto' });
    }),
    resolver: vi.fn(async (id: string, ventaId: string, userId: string, en: Date) => {
      const f = filas.find((x) => x.id === id);
      if (f) Object.assign(f, { status: 'resuelto', saleId: ventaId, resolvedById: userId, resolvedAt: en });
    }),
  };
  return repo satisfies ConflictoOfflineRepository & { filas: ConflictoOfflineData[] };
}

// ── Liquidaciones de plataforma ──────────────────────────────────────────────

export function liquidacionesEnMemoria(inicial: LiquidacionPlataformaData[] = []) {
  const filas: LiquidacionPlataformaData[] = [...inicial];
  const repo = {
    filas,
    crear: vi.fn(async (datos: Omit<LiquidacionPlataformaData, 'id' | '_id' | 'status'>) => {
      const fila = conIds({ ...datos, status: 'active' as const }) as LiquidacionPlataformaData;
      filas.push(fila);
      return { ...fila };
    }),
    buscarPorId: vi.fn(async (id: string) => filas.find((f) => f.id === id) ?? null),
    listar: vi.fn(async (filtro: { sedeId: string; platform?: PlatformCode }) =>
      filas.filter((f) => f.sedeId === filtro.sedeId && (!filtro.platform || f.platform === filtro.platform)),
    ),
    tomarParaAnular: vi.fn(async (id: string, porEmail: string, en: Date) => {
      const f = filas.find((x) => x.id === id && (x.status === 'active' || x.status === 'voiding'));
      if (!f) return null;
      Object.assign(f, { status: 'voiding', voidedByEmail: porEmail, voidedAt: en });
      return { ...f };
    }),
    marcarAnulando: vi.fn(async (id: string) => {
      const f = filas.find((x) => x.id === id);
      if (f) f.status = 'voiding';
    }),
    marcarAnulada: vi.fn(async (id: string) => {
      const f = filas.find((x) => x.id === id);
      if (!f) return null;
      f.status = 'void';
      return { ...f };
    }),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((x) => x.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
    totalesPorPlataforma: vi.fn(async () => []),
  };
  return repo satisfies LiquidacionPlataformaRepository & { filas: LiquidacionPlataformaData[] };
}

// ── Saldo a favor ────────────────────────────────────────────────────────────

export function saldosEnMemoria(inicial: SaldoFavorClienteData[] = []) {
  const filas: (SaldoFavorClienteData & { marcas: string[] })[] = inicial.map((s) => ({
    ...s,
    marcas: [...(s.aplicados ?? [])],
  }));
  const fila = (customerId: string) => filas.find((f) => f.customerId === customerId);
  const repo = {
    filas,
    buscarPorCliente: vi.fn(async (customerId: string) => fila(customerId) ?? null),
    listar: vi.fn(async () => [...filas].sort((a, b) => b.saldo - a.saldo)),
    descontar: vi.fn(async (customerId: string, movimientoId: string, monto: number) => {
      const f = fila(customerId);
      if (!f || f.marcas.includes(movimientoId) || f.saldo < monto) return false;
      f.saldo -= monto;
      f.marcas.push(movimientoId);
      f.aplicados = [...f.marcas];
      return true;
    }),
    sumar: vi.fn(async (customerId: string, movimientoId: string, monto: number, nombre?: string) => {
      const f = fila(customerId);
      if (f?.marcas.includes(movimientoId)) throw new ClaveDuplicadaError('saldo_del_cliente');
      if (f) {
        f.saldo += monto;
        f.marcas.push(movimientoId);
        f.aplicados = [...f.marcas];
        if (nombre) f.customerName = nombre;
      } else {
        const id = nuevoIdDePrueba();
        filas.push({
          id,
          _id: id,
          customerId,
          saldo: monto,
          customerName: nombre,
          aplicados: [movimientoId],
          marcas: [movimientoId],
        });
      }
    }),
    estaMarcado: vi.fn(async (customerId: string, movimientoId: string) => !!fila(customerId)?.marcas.includes(movimientoId)),
    deshacer: vi.fn(async (customerId: string, movimientoId: string, delta: number) => {
      const f = fila(customerId);
      if (!f?.marcas.includes(movimientoId)) return;
      f.saldo += delta;
      f.marcas = f.marcas.filter((m) => m !== movimientoId);
      f.aplicados = [...f.marcas];
    }),
    listarConMarcas: vi.fn(async (limite: number) => filas.filter((f) => f.marcas.length > 0).slice(0, limite)),
    quitarMarcas: vi.fn(async (id: string, ids: readonly string[]) => {
      const f = filas.find((x) => x.id === id);
      if (!f) return;
      f.marcas = f.marcas.filter((m) => !ids.includes(m));
      f.aplicados = [...f.marcas];
    }),
  };
  return repo satisfies SaldoFavorClienteRepository & { filas: typeof filas };
}

export function movimientosSaldoEnMemoria(inicial: SaldoFavorMovimientoData[] = []) {
  const filas: SaldoFavorMovimientoData[] = [...inicial];
  const repo = {
    filas,
    reservar: vi.fn(async (datos: Omit<SaldoFavorMovimientoData, 'id' | '_id'>) => {
      if (filas.some((f) => f.sourceType === datos.sourceType && f.sourceId === datos.sourceId && f.tipo === datos.tipo)) {
        return null;
      }
      const fila = conIds({ ...datos, customerId: datos.customerId ?? null }) as SaldoFavorMovimientoData;
      filas.push(fila);
      return { ...fila };
    }),
    buscarPorOrigen: vi.fn(
      async (sourceType: string, sourceId: string, tipo: string) =>
        filas.find((f) => f.sourceType === sourceType && f.sourceId === sourceId && f.tipo === tipo) ?? null,
    ),
    listarSinAplicar: vi.fn(async (antesDe: Date, limite: number) =>
      filas
        .filter((f) => !f.aplicado && f.customerId && (f.createdAt?.getTime() ?? 0) < antesDe.getTime())
        .slice(0, limite),
    ),
    listarConfirmadosAntesDe: vi.fn(async (ids: readonly string[], antesDe: Date) =>
      filas.filter((f) => ids.includes(f.id) && f.aplicado && (f.createdAt?.getTime() ?? 0) < antesDe.getTime()),
    ),
    confirmar: vi.fn(async (id: string) => {
      const f = filas.find((x) => x.id === id);
      if (f) f.aplicado = true;
    }),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((x) => x.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
    netoPorCliente: vi.fn(async () => {
      const m = new Map<string | null, number>();
      for (const f of filas) {
        const k = f.customerId ?? null;
        m.set(k, (m.get(k) ?? 0) + (f.tipo === 'consumo' ? -f.amount : f.amount));
      }
      return [...m].map(([customerId, neto]) => ({ customerId, neto }));
    }),
  };
  return repo satisfies SaldoFavorMovimientoRepository & { filas: SaldoFavorMovimientoData[] };
}

// ── Notas sin referencia ─────────────────────────────────────────────────────

export function notasSinReferenciaEnMemoria(inicial: NotaSinReferenciaData[] = []) {
  const filas: NotaSinReferenciaData[] = [...inicial];
  const repo = {
    filas,
    crear: vi.fn(async (datos: Omit<NotaSinReferenciaData, 'id' | '_id'>) => {
      if (filas.some((f) => f.idempotencyKey === datos.idempotencyKey)) throw new ClaveDuplicadaError('llave_de_nota');
      const fila = conIds({ ...({ iva: 0, inc: 0, cajaHecha: false, asientoHecho: false, abonoCartera: 0, carteraHecha: false, asignaciones: [] } as object), ...datos }) as NotaSinReferenciaData;
      filas.push(fila);
      return { ...fila };
    }),
    buscarPorId: vi.fn(async (id: string) => filas.find((f) => f.id === id) ?? null),
    buscarPorLlave: vi.fn(async (llave: string) => filas.find((f) => f.idempotencyKey === llave) ?? null),
    listarDeSede: vi.fn(async (sedeId: string, limite: number) => filas.filter((f) => f.sedeId === sedeId).slice(0, limite)),
    listarConAsignacionA: vi.fn(async (ventaId: string) =>
      filas.filter((f) => (f.asignaciones ?? []).some((a) => a.saleId === ventaId)),
    ),
    actualizar: vi.fn(async (id: string, cambios: object) => {
      const f = filas.find((x) => x.id === id);
      if (f) aplicar(f, cambios);
    }),
    tomarTurno: vi.fn(async (id: string, hasta: Date, ahora: Date) => {
      const f = filas.find(
        (x) => x.id === id && x.estado !== 'completa' && (!x.procesandoHasta || x.procesandoHasta < ahora),
      );
      if (!f) return null;
      f.procesandoHasta = hasta;
      return { ...f };
    }),
    soltarTurno: vi.fn(async (id: string, turno: Date) => {
      const f = filas.find((x) => x.id === id && x.procesandoHasta?.getTime() === turno.getTime());
      if (f) f.procesandoHasta = null;
    }),
    listarVaradas: vi.fn(async (antesDe: Date, ahora: Date, limite: number) =>
      filas
        .filter(
          (f) =>
            f.estado === 'en_curso' &&
            (f.createdAt?.getTime() ?? 0) < antesDe.getTime() &&
            (!f.procesandoHasta || f.procesandoHasta < ahora),
        )
        .slice(0, limite),
    ),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((x) => x.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
  };
  return repo satisfies NotaSinReferenciaRepository & { filas: NotaSinReferenciaData[] };
}

// ── Devoluciones ─────────────────────────────────────────────────────────────

export function devolucionDePrueba(campos: Partial<DevolucionData> = {}): DevolucionData {
  const id = campos.id ?? nuevoIdDePrueba();
  return {
    id,
    _id: id,
    saleId: nuevoIdDePrueba(),
    saleNumber: 'FV-000001',
    sedeId: nuevoIdDePrueba(),
    lines: [],
    components: [],
    reason: 'otro',
    restock: 'inventory',
    wasteRecorded: false,
    refundMethod: 'cash',
    refundTotal: 0,
    refundTax: 0,
    tipRefund: 0,
    abonoCartera: 0,
    aSaldoFavor: 0,
    userId: 'u1',
    userEmail: 'caja@x.co',
    createdAt: new Date(),
    ...campos,
  };
}

export function devolucionesEnMemoria(inicial: DevolucionData[] = []) {
  const filas: DevolucionData[] = [...inicial];
  const repo = {
    filas,
    crear: vi.fn(async (datos: Omit<DevolucionData, 'id' | '_id'>) => {
      if (datos.idempotencyKey && filas.some((f) => f.saleId === datos.saleId && f.idempotencyKey === datos.idempotencyKey)) {
        throw new ClaveDuplicadaError('llave_de_devolucion');
      }
      const fila = conIds({ ...({ wasteRecorded: false, abonoCartera: 0, aSaldoFavor: 0, tipRefund: 0, refundTax: 0 } as object), ...datos }) as DevolucionData;
      filas.push(fila);
      return { ...fila };
    }),
    buscarPorId: vi.fn(async (id: string) => filas.find((f) => f.id === id) ?? null),
    buscarPorLlave: vi.fn(
      async (ventaId: string, llave: string) => filas.find((f) => f.saleId === ventaId && f.idempotencyKey === llave) ?? null,
    ),
    listarDeVenta: vi.fn(async (ventaId: string) => filas.filter((f) => f.saleId === ventaId).reverse()),
    todasDeVenta: vi.fn(async (ventaId: string) => filas.filter((f) => f.saleId === ventaId)),
    contarDeVenta: vi.fn(async (ventaId: string) => filas.filter((f) => f.saleId === ventaId).length),
    actualizar: vi.fn(async (id: string, cambios: object) => {
      const f = filas.find((x) => x.id === id);
      if (f) aplicar(f, cambios);
    }),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((x) => x.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
    tomarTurno: vi.fn(async (id: string, hasta: Date, ahora: Date) => {
      const f = filas.find(
        (x) =>
          x.id === id &&
          ESTADOS_ABIERTOS.includes(x.estado as 'en_curso') &&
          (!x.procesandoHasta || x.procesandoHasta < ahora),
      );
      if (!f) return null;
      f.procesandoHasta = hasta;
      return { ...f };
    }),
    soltarTurno: vi.fn(async (id: string, turno: Date) => {
      const f = filas.find((x) => x.id === id && x.procesandoHasta?.getTime() === turno.getTime());
      if (f) f.procesandoHasta = null;
    }),
    listarAbiertas: vi.fn(async (sedeIds: readonly string[] | null, pagina: number, limite: number) => {
      const todas = filas.filter(
        (f) => ESTADOS_ABIERTOS.includes(f.estado as 'en_curso') && (!sedeIds || sedeIds.includes(f.sedeId)),
      );
      return { items: todas.slice((pagina - 1) * limite, pagina * limite), total: todas.length };
    }),
    listarVaradas: vi.fn(async (antesDe: Date, ahora: Date, limite: number) =>
      filas
        .filter(
          (f) =>
            f.estado === 'en_curso' &&
            (f.createdAt?.getTime() ?? 0) < antesDe.getTime() &&
            (!f.procesandoHasta || f.procesandoHasta < ahora),
        )
        .slice(0, limite),
    ),
    contarSinNotaPorVenta: vi.fn(async (ventaIds: readonly string[]) => {
      const m = new Map<string, number>();
      for (const f of filas) {
        const e = (f.notaFiscal as { estado?: string } | undefined)?.estado;
        if (ventaIds.includes(f.saleId) && e !== 'emitida' && e !== 'sin_nota') m.set(f.saleId, (m.get(f.saleId) ?? 0) + 1);
      }
      return m;
    }),
    listarSinNota: vi.fn(async (ventaId: string) =>
      filas.filter((f) => f.saleId === ventaId && (f.notaFiscal as { estado?: string } | undefined)?.estado !== 'emitida'),
    ),
  };
  return repo satisfies DevolucionRepository & { filas: DevolucionData[] };
}

// ── Ventas ───────────────────────────────────────────────────────────────────

export function ventaDePrueba(campos: Partial<VentaData> = {}): VentaData {
  const id = campos.id ?? nuevoIdDePrueba();
  return {
    id,
    _id: id,
    saleNumber: 'FV-000001',
    sedeId: nuevoIdDePrueba(),
    cashierId: 'u1',
    cashierEmail: 'caja@x.co',
    status: 'completed',
    lines: [],
    components: [],
    packaging: [],
    packagingExplicit: false,
    subtotal: 0,
    discountTotal: 0,
    taxableBase: 0,
    taxTotal: 0,
    total: 0,
    bagTaxTotal: 0,
    tip: 0,
    orderType: 'mostrador',
    deliveryFee: 0,
    payment: { method: 'cash' },
    createdAt: new Date(),
    ...campos,
  } as VentaData;
}

/** Ventas en memoria con los índices únicos (consecutivo por sede, llave de cobro, pedido de plataforma). */
export function ventasEnMemoria(inicial: VentaData[] = []) {
  const filas: VentaData[] = [...inicial];
  const copia = (v: VentaData): VentaData => structuredClone(v);
  const documento = (d: unknown) => d as NonNullable<VentaData['documentoFiscal']>;
  const repo = {
    filas,
    crear: vi.fn(async (datos: Omit<VentaData, 'id' | '_id'>) => {
      if (filas.some((f) => f.sedeId === datos.sedeId && f.saleNumber === datos.saleNumber)) {
        throw new ClaveDuplicadaError('numero_de_venta');
      }
      if (datos.offlineId && filas.some((f) => f.offlineId === datos.offlineId)) throw new ClaveDuplicadaError('llave_de_cobro');
      if (
        datos.platform?.externalId &&
        datos.status === 'completed' &&
        filas.some(
          (f) =>
            f.status === 'completed' &&
            f.platform?.code === datos.platform!.code &&
            f.platform?.externalId === datos.platform!.externalId,
        )
      ) {
        throw new ClaveDuplicadaError('pedido_plataforma');
      }
      const fila = conIds(datos) as VentaData;
      filas.push(fila);
      return copia(fila);
    }),
    buscarPorId: vi.fn(async (id: string) => {
      const f = filas.find((x) => x.id === id);
      return f ? copia(f) : null;
    }),
    buscarPorLlave: vi.fn(async (llave: string) => {
      const f = filas.find((x) => x.offlineId === llave);
      return f ? copia(f) : null;
    }),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((x) => x.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
    listarDeSede: vi.fn(async (sedeId: string, pagina: number, limite: number) => {
      const todas = filas.filter((f) => f.sedeId === sedeId).reverse();
      return { total: todas.length, rows: todas.slice((pagina - 1) * limite, pagina * limite).map(copia) };
    }),
    resumenCompletadasDesde: vi.fn(async (sedeId: string, desde: Date) => {
      const v = filas.filter(
        (f) => f.sedeId === sedeId && f.status === 'completed' && (f.createdAt?.getTime() ?? 0) >= desde.getTime(),
      );
      return { count: v.length, total: v.reduce((s, x) => s + x.total, 0) };
    }),
    pendientesDeContingencia: vi.fn(async (muestra: number) => {
      const v = filas.filter((f) => f.documentoFiscal?.estado === 'pendiente_contingencia_07');
      return { total: v.length, ventas: v.slice(0, muestra).map((x) => ({ saleNumber: x.saleNumber, createdAt: x.createdAt })) };
    }),
    listarConEmpaqueDesde: vi.fn(async (sedeId: string, desde: Date, limite: number) =>
      filas
        .filter(
          (f) =>
            f.sedeId === sedeId &&
            f.status === 'completed' &&
            f.packagingExplicit &&
            (f.createdAt?.getTime() ?? 0) >= desde.getTime(),
        )
        .reverse()
        .slice(0, limite)
        .map(copia),
    ),
    buscarPedidoDePlataforma: vi.fn(async (code: PlatformCode, externalId: string) => {
      const f = filas.find((x) => x.status === 'completed' && x.platform?.code === code && x.platform.externalId === externalId);
      return f ? { externalId, saleNumber: f.saleNumber } : null;
    }),
    buscarPedidosDePlataforma: vi.fn(async (code: PlatformCode, externalIds: readonly string[]) =>
      filas
        .filter((x) => x.status === 'completed' && x.platform?.code === code && externalIds.includes(x.platform.externalId))
        .map((x) => ({ externalId: x.platform!.externalId, saleNumber: x.saleNumber })),
    ),
    listarPedidosDePlataforma: vi.fn(
      async (filtro: { sedeId: string; platform?: PlatformCode; pendientes?: boolean; limite: number }) =>
        filas
          .filter(
            (x) =>
              x.sedeId === filtro.sedeId &&
              x.status === 'completed' &&
              x.platform &&
              (!filtro.platform || x.platform.code === filtro.platform) &&
              (!filtro.pendientes || !x.platform.settlementId),
          )
          .reverse()
          .slice(0, filtro.limite)
          .map(copia),
    ),
    totalesDePlataformas: vi.fn(async () => ({ ventas: [], porCobrar: [] })),
    listarLibresParaLiquidar: vi.fn(async (ids: readonly string[], sedeId: string, platform: PlatformCode) =>
      filas
        .filter(
          (x) =>
            ids.includes(x.id) &&
            x.sedeId === sedeId &&
            x.status === 'completed' &&
            x.platform?.code === platform &&
            !x.platform.settlementId,
        )
        .map(copia),
    ),
    reservarParaLiquidacion: vi.fn(
      async (ids: readonly string[], sedeId: string, platform: PlatformCode, liquidacionId: string) => {
        let n = 0;
        for (const x of filas) {
          if (
            ids.includes(x.id) &&
            x.sedeId === sedeId &&
            x.status === 'completed' &&
            x.platform?.code === platform &&
            !x.platform.settlementId
          ) {
            x.platform.settlementId = liquidacionId;
            n++;
          }
        }
        return n;
      },
    ),
    liberarDeLiquidacion: vi.fn(async (liquidacionId: string) => {
      for (const x of filas) if (x.platform?.settlementId === liquidacionId) delete x.platform.settlementId;
    }),
    tomarParaAnular: vi.fn(async (id: string, bloquean: readonly string[]) => {
      const f = filas.find(
        (x) =>
          x.id === id &&
          x.status !== 'void' &&
          !x.platform?.settlementId &&
          !(x.offlineOverride?.faltantes ?? []).some((q) => bloquean.includes(q.status ?? '')),
      );
      if (!f) return null;
      f.status = 'void';
      return copia(f);
    }),
    deshacerAnulacion: vi.fn(async (id: string) => {
      const f = filas.find((x) => x.id === id && x.status === 'void');
      if (f) f.status = 'completed';
    }),
    anularFaltantesPendientes: vi.fn(async (id: string) => {
      const f = filas.find((x) => x.id === id);
      for (const q of f?.offlineOverride?.faltantes ?? []) if (q.status === 'pendiente') q.status = 'anulado';
    }),
    fijarNotaAnulacion: vi.fn(async (id: string, nota: Record<string, unknown>) => {
      const f = filas.find((x) => x.id === id);
      if (f) f.notaAnulacion = nota;
    }),
    fijarDocumentoFiscalSiPendiente: vi.fn(async (id: string, d: unknown) => {
      const f = filas.find((x) => x.id === id && x.documentoFiscal?.estado === 'pendiente_contingencia_07');
      if (f) f.documentoFiscal = documento(d);
    }),
    fijarDocumentoFiscalSiNoEmitido: vi.fn(async (id: string, d: unknown) => {
      const f = filas.find((x) => x.id === id && x.documentoFiscal?.estado !== 'emitido');
      if (f) f.documentoFiscal = documento(d);
    }),
    fijarDocumentoFiscalSiPendienteOIgual: vi.fn(async (id: string, documentoId: string, d: unknown) => {
      const f = filas.find(
        (x) =>
          x.id === id &&
          (x.documentoFiscal?.estado === 'pendiente_contingencia_07' || x.documentoFiscal?.documentoId === documentoId),
      );
      if (f) f.documentoFiscal = documento(d);
    }),
    listarConFaltantes: vi.fn(async (sedeId: string, estados: readonly string[], limite: number) =>
      filas
        .filter(
          (x) =>
            x.sedeId === sedeId &&
            x.status === 'completed' &&
            (x.offlineOverride?.faltantes ?? []).some((q) => estados.includes(q.status ?? '')),
        )
        .reverse()
        .slice(0, limite)
        .map(copia),
    ),
    tomarRegularizacion: vi.fn(async (id: string, ahora: Date, antesDe: Date) => {
      const f = filas.find(
        (x) =>
          x.id === id &&
          x.status === 'completed' &&
          (!x.offlineOverride?.regularizandoAt || x.offlineOverride.regularizandoAt < antesDe),
      );
      if (!f?.offlineOverride) return null;
      f.offlineOverride.regularizandoAt = ahora;
      return copia(f);
    }),
    soltarRegularizacion: vi.fn(async (id: string) => {
      const f = filas.find((x) => x.id === id);
      if (f?.offlineOverride) delete f.offlineOverride.regularizandoAt;
    }),
    listarCompletadasDelRango: vi.fn(
      async (filtro: { desde: Date; hasta: Date; sedeIds: readonly string[] | null }) =>
        filas
          .filter(
            (v) =>
              v.status === 'completed' &&
              (!filtro.sedeIds || filtro.sedeIds.includes(v.sedeId)) &&
              (v.createdAt ?? new Date(0)) >= filtro.desde &&
              (v.createdAt ?? new Date(0)) < filtro.hasta,
          )
          .map(copia),
    ),
    listarQueConsumieronLote: vi.fn(async (loteId: string, sedeIds: readonly string[] | null) =>
      filas
        .filter(
          (v) =>
            (!sedeIds || sedeIds.includes(v.sedeId)) &&
            v.components.some((c) => c.consumedLots.some((l) => l.lotId === loteId)),
        )
        .map(copia),
    ),
    marcarFaltantes: vi.fn(async (id: string, desde: string, hacia: string, extra: object = {}, productId?: string) => {
      const f = filas.find((x) => x.id === id);
      for (const q of f?.offlineOverride?.faltantes ?? []) {
        if (q.status === desde && (!productId || q.productId === productId)) Object.assign(q, { status: hacia, ...extra });
      }
    }),
  };
  return repo satisfies VentaRepository & { filas: VentaData[] };
}

// ── Dobles ligeros de otros módulos (existencias y turno de caja) ───────────

/** Existencias de la sede: `leer` entrega las filas vigentes (productId, qty) en cada consulta. */
export function existenciasEnMemoria(leer: () => { productId: string; qty: number }[] = () => []) {
  return {
    listar: vi.fn(async () =>
      leer().map((i) => {
        const id = nuevoIdDePrueba();
        return { id, _id: id, productId: i.productId, sedeId: 'sede', qty: i.qty };
      }),
    ),
  };
}

/** Turno de caja de la sede: siempre abierto (con ese id), o ninguno si `abierta` es `false`. */
export function turnoAbiertoEnMemoria(opciones: { id?: string; abierta?: () => boolean } = {}) {
  const id = opciones.id ?? nuevoIdDePrueba();
  return {
    id,
    buscarAbierta: vi.fn(async (sedeId: string) =>
      (opciones.abierta ? opciones.abierta() : true)
        ? { id, _id: id, sedeId, status: 'open', openingAmount: 0, openedById: 'u1', openedByEmail: 'c@x.co', openedAt: new Date() }
        : null,
    ),
  };
}

/** El documento que recibe `crear`, con el `id` (y `_id`) que le pondría la base. */
export function conIdNuevo<T extends object>(doc: T): T & { id: string; _id: string } {
  const id = nuevoIdDePrueba();
  return { ...doc, id, _id: id };
}

/**
 * Repositorio de devoluciones para las pruebas de `SaleReturnsService`: lo que
 * la prueba llama «previas» es lo ya registrado de la venta; `crear` entrega el
 * registro (el mismo objeto que el servicio va a ir completando) y lo deja en
 * `ultimo` para poder leerlo después.
 */
export function devolucionesDePrueba(opciones: { previas?: () => unknown[]; alCrear?: (doc: object) => DevolucionData } = {}) {
  const estado: { ultimo?: DevolucionData } = {};
  const previas = () => (opciones.previas?.() ?? []) as DevolucionData[];
  const repo = {
    estado,
    crear: vi.fn(async (doc: object) => {
      estado.ultimo = opciones.alCrear ? opciones.alCrear(doc) : (conIdNuevo(doc) as unknown as DevolucionData);
      return estado.ultimo;
    }),
    buscarPorId: vi.fn(async () => estado.ultimo ?? null),
    buscarPorLlave: vi.fn(async () => null),
    listarDeVenta: vi.fn(async () => previas()),
    todasDeVenta: vi.fn(async () => previas()),
    contarDeVenta: vi.fn(async () => previas().length),
    actualizar: vi.fn(async () => undefined),
    eliminar: vi.fn(async () => undefined),
    tomarTurno: vi.fn(async () => estado.ultimo ?? null),
    soltarTurno: vi.fn(async () => undefined),
    listarAbiertas: vi.fn(async () => ({ items: [], total: 0 })),
    listarVaradas: vi.fn(async () => []),
    contarSinNotaPorVenta: vi.fn(async () => new Map<string, number>()),
    listarSinNota: vi.fn(async () => []),
  };
  return repo satisfies DevolucionRepository & { estado: typeof estado };
}
