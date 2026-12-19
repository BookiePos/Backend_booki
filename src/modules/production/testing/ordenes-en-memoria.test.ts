import { vi } from 'vitest';
import type {
  CambiosOrdenProduccion,
  CierreOrden,
  CosteoOrden,
  OrdenProduccionData,
} from '../domain/produccion';
import {
  OPEN_PRODUCTION_STATUSES,
  type ProductionOrderStatus,
} from '../domain/production.constants';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

/**
 * Repositorio de órdenes de producción en memoria para las pruebas de servicio.
 * Se porta como el de Mongo: entrega copias, la reserva del cierre está
 * condicionada al estado abierto y devuelve la orden ya cerrada. Las filas
 * quedan en `filas` para sembrar y leer el estado; lleva `vi.fn` para espiar.
 */
export function ordenesProduccionEnMemoria(iniciales: Partial<OrdenProduccionData>[] = []) {
  const filas: OrdenProduccionData[] = iniciales.map((o) => {
    const id = o.id ?? nuevoIdDePrueba();
    return {
      number: 'OP-000001',
      status: 'draft',
      date: '2026-10-13',
      productName: 'Terminado',
      unit: 'und',
      plannedQty: 1,
      producedQty: 0,
      lines: [],
      extraCost: 0,
      packagingCost: 0,
      materialsCost: 0,
      totalCost: 0,
      unitCost: 0,
      createdByEmail: 'prueba@bookipos.local',
      ...o,
      id,
      _id: id,
    } as OrdenProduccionData;
  });
  const copia = <T>(v: T): T => structuredClone(v);
  const fila = (id: string) => filas.find((f) => f.id === id);
  return {
    filas,
    crear: vi.fn(async (nueva: Partial<OrdenProduccionData>) => {
      const id = nuevoIdDePrueba();
      const creada = { ...nueva, id, _id: id } as OrdenProduccionData;
      filas.push(creada);
      return copia(creada);
    }),
    listar: vi.fn(async (filtro: { sedeIds: readonly string[] | null; estado?: ProductionOrderStatus }) =>
      filas
        .filter((f) => (!filtro.sedeIds || filtro.sedeIds.includes(f.sedeId)) && (!filtro.estado || f.status === filtro.estado))
        .map(copia),
    ),
    buscarPorId: vi.fn(async (id: string) => {
      const f = fila(id);
      return f ? copia(f) : null;
    }),
    actualizar: vi.fn(async (id: string, cambios: CambiosOrdenProduccion) => {
      const f = fila(id);
      if (!f) return null;
      if (cambios.date !== undefined) f.date = cambios.date;
      if (cambios.note !== undefined) f.note = cambios.note;
      if (cambios.insumos) {
        f.lines = copia(cambios.insumos.lines);
        f.extraCost = cambios.insumos.extraCost;
        f.packagingCost = cambios.insumos.packagingCost;
        f.bomId = cambios.insumos.bomId;
      }
      if (cambios.plannedQty !== undefined) f.plannedQty = cambios.plannedQty;
      return copia(f);
    }),
    cambiarEstado: vi.fn(async (id: string, estado: ProductionOrderStatus) => {
      const f = fila(id);
      if (!f) return null;
      f.status = estado;
      return copia(f);
    }),
    reservarCierre: vi.fn(async (id: string, cierre: CierreOrden) => {
      const f = fila(id);
      if (!f || !OPEN_PRODUCTION_STATUSES.includes(f.status)) return null;
      const { consumidos, ...resto } = cierre;
      Object.assign(f, resto, { status: 'done' });
      consumidos.forEach((qty, i) => {
        const l = f.lines[i];
        if (l) l.qtyConsumed = qty;
      });
      return copia(f);
    }),
    registrarCosteo: vi.fn(async (id: string, costeo: CosteoOrden) => {
      const f = fila(id);
      if (!f) return null;
      f.materialsCost = costeo.materialsCost;
      f.totalCost = costeo.totalCost;
      f.unitCost = costeo.unitCost;
      costeo.renglones.forEach((r, i) => {
        const l = f.lines[i];
        if (l) Object.assign(l, r);
      });
      return copia(f);
    }),
    ultimasTerminadasPorProducto: vi.fn(async () => []),
  };
}
