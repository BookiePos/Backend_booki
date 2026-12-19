import { vi } from 'vitest';
import type { CambiosOrdenCompra, OrdenCompraData, RecepcionData } from '../domain/compras';
import type { PurchaseOrderStatus } from '../domain/purchasing.constants';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

/**
 * Repositorio de órdenes de compra en memoria para las pruebas de servicio.
 * Se porta como el de Mongo: entrega copias (nadie muta la fila por
 * referencia), la reserva de avance es condicionada y la recepción se agrega.
 * Las filas quedan en `filas` para sembrar y leer el estado; lleva `vi.fn`
 * para espiar las llamadas.
 */
export function ordenesEnMemoria(iniciales: Partial<OrdenCompraData>[] = []) {
  const filas: OrdenCompraData[] = iniciales.map((o) => {
    const id = o.id ?? nuevoIdDePrueba();
    return {
      number: 'OC-000001',
      supplierName: 'Proveedor',
      status: 'sent',
      issueDate: '2026-10-13',
      lines: [],
      subtotal: 0,
      taxAmount: 0,
      total: 0,
      receipts: [],
      createdByEmail: 'prueba@bookipos.local',
      ...o,
      id,
      _id: id,
    } as OrdenCompraData;
  });
  const copia = <T>(v: T): T => structuredClone(v);
  const fila = (id: string) => filas.find((f) => f.id === id);
  return {
    filas,
    nuevoIdRecepcion: vi.fn(() => nuevoIdDePrueba()),
    crear: vi.fn(async (nueva: Partial<OrdenCompraData>) => {
      const id = nuevoIdDePrueba();
      const creada = { receipts: [], ...nueva, id, _id: id } as OrdenCompraData;
      filas.push(creada);
      return copia(creada);
    }),
    listar: vi.fn(async (filtro: { sedeIds: readonly string[] | null; estado?: PurchaseOrderStatus }) =>
      filas
        .filter((f) => (!filtro.sedeIds || filtro.sedeIds.includes(f.sedeId)) && (!filtro.estado || f.status === filtro.estado))
        .map(copia),
    ),
    buscarPorId: vi.fn(async (id: string) => {
      const f = fila(id);
      return f ? copia(f) : null;
    }),
    actualizar: vi.fn(async (id: string, cambios: CambiosOrdenCompra) => {
      const f = fila(id);
      if (!f) return null;
      const { renglones, ...simples } = cambios;
      for (const [k, v] of Object.entries(simples)) if (v !== undefined) (f as unknown as Record<string, unknown>)[k] = v;
      if (renglones) Object.assign(f, renglones);
      return copia(f);
    }),
    cambiarEstado: vi.fn(async (id: string, estado: PurchaseOrderStatus) => {
      const f = fila(id);
      if (!f) return null;
      f.status = estado;
      return copia(f);
    }),
    reservarAvance: vi.fn(async (id: string, lineIndex: number, qty: number, tope: number) => {
      const f = fila(id);
      const l = f?.lines[lineIndex];
      if (!f || !l || !(l.qtyReceived <= tope)) return null;
      l.qtyReceived += qty;
      return copia(f);
    }),
    devolverAvance: vi.fn(async (id: string, lineIndex: number, qty: number) => {
      const l = fila(id)?.lines[lineIndex];
      if (l) l.qtyReceived -= qty;
    }),
    registrarRecepcion: vi.fn(async (id: string, recepcion: RecepcionData, estado: PurchaseOrderStatus) => {
      const f = fila(id);
      if (!f) return;
      f.receipts.push(copia(recepcion));
      f.status = estado;
    }),
  };
}
