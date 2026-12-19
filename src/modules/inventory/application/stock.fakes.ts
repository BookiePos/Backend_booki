import type {
  ExistenciaData,
  LoteData,
  MovimientoData,
} from '../domain/existencias';
import type { ExistenciaRepository } from '../domain/repositories/existencia.repository';
import type { LoteRepository } from '../domain/repositories/lote.repository';
import type { MovimientoRepository } from '../domain/repositories/movimiento.repository';
import type { TransaccionInventario } from '../domain/repositories/unidad-de-trabajo';

/**
 * Repositorios en memoria para las pruebas de servicio: guardan el estado en
 * arreglos y aplican los mismos contratos que la implementación de Mongo
 * (`$inc` con upsert, descuento condicional, kardex que solo crece).
 */
let contador = 0;
const nuevoId = (): string => (++contador).toString(16).padStart(24, '0');

export interface EstadoInventario {
  items: ExistenciaData[];
  lotes: LoteData[];
  movs: MovimientoData[];
}

export function crearFakesInventario(inicial: Partial<EstadoInventario> = {}) {
  const state: EstadoInventario = {
    items: inicial.items ?? [],
    lotes: inicial.lotes ?? [],
    movs: inicial.movs ?? [],
  };
  const llamadas = { transacciones: 0, fijarCantidad: [] as { id: string; qty: number }[] };

  const existencias: ExistenciaRepository = {
    buscar: async (p, s) => state.items.find((i) => i.productId === p && i.sedeId === s) ?? null,
    existe: async (p, s) => state.items.some((i) => i.productId === p && i.sedeId === s),
    sumar: async (p, s, qty) => {
      let it = state.items.find((i) => i.productId === p && i.sedeId === s);
      if (!it) {
        const id = nuevoId();
        it = { id, _id: id, productId: p, sedeId: s, qty: 0 };
        state.items.push(it);
      }
      it.qty += qty;
      return { ...it };
    },
    descontarSiHay: async (p, s, qty) => {
      const it = state.items.find((i) => i.productId === p && i.sedeId === s && i.qty >= qty);
      if (!it) return null;
      it.qty -= qty;
      return { ...it };
    },
    crear: async (p, s, qty) => {
      const id = nuevoId();
      const it: ExistenciaData = { id, _id: id, productId: p, sedeId: s, qty };
      state.items.push(it);
      return { ...it };
    },
    listar: async () => [...state.items],
    listarDeProducto: async (p) => state.items.filter((i) => i.productId === p).map((i) => ({ ...i })),
    ponerEnCero: async (id) => {
      const it = state.items.find((i) => i.id === id);
      if (it) it.qty = 0;
    },
    eliminarDeProducto: async (p) => {
      state.items = state.items.filter((i) => i.productId !== p);
    },
    sumarPorProducto: async () => new Map(),
  };

  const lotes: LoteRepository = {
    crear: async (datos) => {
      const id = nuevoId();
      const lote: LoteData = { ...datos, id, _id: id };
      state.lotes.push(lote);
      return { ...lote };
    },
    buscarPorIds: async (ids) => state.lotes.filter((l) => ids.includes(l.id)),
    buscarPorCodigo: async () => [],
    buscarDeProductoPorCodigo: async (p, c) =>
      state.lotes.filter((l) => l.productId === p && l.lotCode === c),
    sumarAExistente: async (c, qty) => {
      const l = state.lotes.find(
        (x) =>
          x.productId === c.productoId &&
          x.sedeId === c.sedeId &&
          x.lotCode === c.lotCode &&
          (x.expiresAt ?? null)?.valueOf() === (c.expiresAt ?? null)?.valueOf(),
      );
      if (!l) return null;
      l.qty += qty;
      l.initialQty += qty;
      return { ...l };
    },
    buscarDeProductoEnSede: async (id, p, s) =>
      state.lotes.find((l) => l.id === id && l.productId === p && l.sedeId === s) ?? null,
    listarAbiertos: async (p, s) =>
      state.lotes.filter((l) => l.productId === p && l.sedeId === s && l.qty > 0).map((l) => ({ ...l })),
    fijarCantidad: async (id, qty) => {
      llamadas.fijarCantidad.push({ id, qty });
      const l = state.lotes.find((x) => x.id === id);
      if (l) l.qty = qty;
    },
    devolver: async (id, qty) => {
      const l = state.lotes.find((x) => x.id === id);
      if (l) l.qty += qty;
    },
    listarVigentes: async () => [],
    listarPorEstado: async () => [],
    listarQueVencenAntesDe: async () => [],
    resumenPorProductoYSede: async () => [],
    reasignarProducto: async () => 0,
    eliminarDeProducto: async (p) => {
      state.lotes = state.lotes.filter((l) => l.productId !== p);
    },
  };

  const movimientos: MovimientoRepository = {
    notasDeSalidasDeProduccion: async () => [],
    registrar: async (lineas) => {
      const creados = lineas.map((l) => {
        const id = nuevoId();
        return { ...l, id, _id: id } as MovimientoData;
      });
      state.movs.push(...creados);
      return creados;
    },
    resumenDeMuestra: async (p, s) => {
      const m = state.movs.filter((x) => x.productId === p && x.sedeId === s && x.type === 'sample');
      if (m.length === 0) return null;
      return {
        sembrado: m.reduce((a, x) => a + (x.delta > 0 ? x.delta : 0), 0),
        bajas: m.filter((x) => x.delta < 0).length,
      };
    },
    tieneHistoriaReal: async (p) =>
      state.movs.some((x) => x.productId === p && !['sample', 'sale', 'sale_void'].includes(x.type)),
    listarPaginado: async () => ({ total: 0, rows: [] }),
    listarMermas: async () => state.movs.filter((m) => m.type === 'waste'),
    eliminarDeProducto: async (p) => {
      state.movs = state.movs.filter((m) => m.productId !== p);
    },
  };

  const transaccion: TransaccionInventario = {
    ejecutar: async (fn) => {
      llamadas.transacciones += 1;
      return fn(undefined);
    },
  };

  return { state, llamadas, existencias, lotes, movimientos, transaccion };
}

/** Ficha de producto mínima para las pruebas (con `id` y su alias `_id`). */
export function fichaDe<T extends Record<string, unknown>>(id: string, resto: T) {
  return { id, _id: id, ...resto };
}
