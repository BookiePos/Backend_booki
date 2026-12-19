import { vi } from 'vitest';
import type { CambiosComanda, CambiosMesa, ComandaData, MesaData, NuevoItemComanda } from '../domain/restaurante';
import type { TableStatus } from '../domain/restaurant.constants';
import type { TotalesComanda } from '../domain/totales-comanda';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

const copia = <T>(v: T): T => structuredClone(v);

/**
 * Repositorio de mesas en memoria para las pruebas de servicio. Entrega copias
 * y lleva `vi.fn` para espiar las llamadas; las filas quedan en `filas`.
 */
export function mesasEnMemoria(iniciales: Partial<MesaData>[] = []) {
  const filas: MesaData[] = iniciales.map((m) => {
    const id = m.id ?? nuevoIdDePrueba();
    return { name: 'Mesa', zone: 'Principal', seats: 4, status: 'free', active: true, ...m, id, _id: id } as MesaData;
  });
  const fila = (id: string) => filas.find((f) => f.id === id);
  return {
    filas,
    listar: vi.fn(async (sedeIds: readonly string[] | null) =>
      filas.filter((f) => !sedeIds || sedeIds.includes(f.sedeId)).map(copia),
    ),
    buscarPorId: vi.fn(async (id: string) => {
      const f = fila(id);
      return f ? copia(f) : null;
    }),
    crear: vi.fn(async (nueva: Partial<MesaData>) => {
      const id = nuevoIdDePrueba();
      const creada = { active: true, ...nueva, id, _id: id } as MesaData;
      filas.push(creada);
      return copia(creada);
    }),
    actualizar: vi.fn(async (id: string, cambios: CambiosMesa) => {
      const f = fila(id) as unknown as Record<string, unknown> | undefined;
      if (!f) return null;
      for (const [k, v] of Object.entries(cambios)) if (v !== undefined) f[k] = v;
      return copia(f as unknown as MesaData);
    }),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((f) => f.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
    ocupar: vi.fn(async (id: string, comandaId: string) => {
      const f = fila(id);
      if (f) Object.assign(f, { status: 'occupied', currentOrderId: comandaId });
    }),
    cambiarEstado: vi.fn(async (id: string, estado: TableStatus) => {
      const f = fila(id);
      if (f) f.status = estado;
    }),
    liberar: vi.fn(async (id: string) => {
      const f = fila(id);
      if (f) Object.assign(f, { status: 'free', currentOrderId: null });
    }),
  };
}

/**
 * Repositorio de comandas en memoria para las pruebas de servicio. Aplica los
 * cambios como el de Mongo (`undefined` = no tocar, `posOrderId: null` = quitar
 * la cuenta) y entrega copias.
 */
export function comandasEnMemoria(iniciales: Partial<ComandaData>[] = []) {
  const filas: ComandaData[] = iniciales.map((c) => {
    const id = c.id ?? nuevoIdDePrueba();
    return {
      number: 'CMD-000001',
      tableName: 'Mesa 1',
      guests: 1,
      status: 'open',
      items: [],
      subtotal: 0,
      incRate: 8,
      incAmount: 0,
      tipRate: 10,
      tipAccepted: true,
      tipAmount: 0,
      total: 0,
      waiterEmail: 'mesero@erp.local',
      ...c,
      id,
      _id: id,
    } as ComandaData;
  });
  const fila = (id: string) => filas.find((f) => f.id === id);
  const fijar = (f: ComandaData, t: TotalesComanda) => Object.assign(f, t);
  return {
    filas,
    crear: vi.fn(async (nueva: Partial<ComandaData>) => {
      const id = nuevoIdDePrueba();
      const creada = { items: [], ...nueva, id, _id: id } as ComandaData;
      filas.push(creada);
      return copia(creada);
    }),
    listar: vi.fn(async (filtro: { sedeIds: readonly string[] | null; estado?: string }) =>
      filas
        .filter((f) => (!filtro.sedeIds || filtro.sedeIds.includes(f.sedeId)) && (!filtro.estado || f.status === filtro.estado))
        .map(copia),
    ),
    buscarPorId: vi.fn(async (id: string) => {
      const f = fila(id);
      return f ? copia(f) : null;
    }),
    agregarItems: vi.fn(async (id: string, items: NuevoItemComanda[], totales: TotalesComanda) => {
      const f = fila(id);
      if (!f) return null;
      f.items.push(...items.map((i) => ({ ...i, _id: nuevoIdDePrueba() })));
      fijar(f, totales);
      return copia(f);
    }),
    quitarItem: vi.fn(async (id: string, itemId: string, totales: TotalesComanda) => {
      const f = fila(id);
      if (!f) return null;
      f.items = f.items.filter((i) => i._id !== itemId);
      fijar(f, totales);
      return copia(f);
    }),
    enviarACocina: vi.fn(async (id: string, enviadaEn: Date) => {
      const f = fila(id);
      if (!f) return null;
      for (const i of f.items) i.sentToKitchen = true;
      Object.assign(f, { status: 'sent', sentAt: enviadaEn });
      return copia(f);
    }),
    actualizar: vi.fn(async (id: string, cambios: CambiosComanda) => {
      const f = fila(id);
      if (!f) return null;
      const { totales, posOrderId, ...simples } = cambios;
      for (const [k, v] of Object.entries(simples)) if (v !== undefined) (f as unknown as Record<string, unknown>)[k] = v;
      if (totales) fijar(f, totales);
      if (posOrderId === null) delete f.posOrderId;
      else if (posOrderId !== undefined) f.posOrderId = posOrderId;
      return copia(f);
    }),
  };
}
