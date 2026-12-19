import { vi } from 'vitest';
import type { ClienteData } from '../domain/customer';
import type { ClienteRepository } from '../domain/repositories/cliente.repository';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

/**
 * Repositorio de clientes en memoria para las pruebas de servicio. Aplica los
 * cambios como el de Mongo (`undefined` = no tocar, `null` = quitar el campo) y
 * lleva `vi.fn` para espiar las llamadas. Las filas quedan en `filas`.
 */
export function clientesEnMemoria(iniciales: Partial<ClienteData>[] = []) {
  const filas: ClienteData[] = iniciales.map((c) => {
    const id = c.id ?? nuevoIdDePrueba();
    return { name: 'Cliente', docType: 'CC', docNumber: '1', creditLimit: 0, active: true, ...c, id, _id: id };
  });
  const repo = {
    filas,
    listar: vi.fn(async (_filtro: { busqueda?: string; incluirInactivos: boolean }, _limite: number) => [...filas]),
    buscarPorId: vi.fn(async (id: string) => filas.find((f) => f.id === id) ?? null),
    crear: vi.fn(async (nuevo: Partial<ClienteData>) => {
      const id = nuevoIdDePrueba();
      const fila = { ...nuevo, id, _id: id } as ClienteData;
      filas.push(fila);
      return fila;
    }),
    actualizar: vi.fn(async (id: string, cambios: Record<string, unknown>) => {
      const fila = filas.find((f) => f.id === id) as unknown as Record<string, unknown> | undefined;
      if (!fila) return null;
      for (const [k, v] of Object.entries(cambios)) {
        if (v === undefined) continue;
        if (v === null) delete fila[k];
        else fila[k] = v;
      }
      return fila as unknown as ClienteData;
    }),
  } satisfies ClienteRepository & { filas: ClienteData[] };
  return repo;
}
