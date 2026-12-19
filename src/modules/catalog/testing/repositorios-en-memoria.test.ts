import { vi } from 'vitest';
import type { ProductoVendibleData } from '../domain/producto-vendible';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

/**
 * Repositorio de productos vendibles en memoria para las pruebas de servicio.
 * Aplica los cambios como el de Mongo (`undefined` = no tocar, `null` = quitar
 * el campo) y lleva `vi.fn` para espiar las llamadas. Las filas quedan en
 * `filas` para sembrar y leer el estado.
 */
export function vendiblesEnMemoria(iniciales: Partial<ProductoVendibleData>[] = []) {
  const filas: ProductoVendibleData[] = iniciales.map((p) => {
    const id = p.id ?? nuevoIdDePrueba();
    return {
      sku: 'SKU',
      name: 'Producto',
      salePrice: 0,
      ivaRate: 19,
      ivaType: 'gravado',
      sourceType: 'inventory',
      recipe: [],
      packaging: [],
      laborCost: 0,
      packagingCost: 0,
      active: true,
      autoFromInventory: false,
      ...p,
      id,
      _id: id,
    } as ProductoVendibleData;
  });
  const buscar = async (id: string) => filas.find((f) => f.id === id) ?? null;
  return {
    filas,
    buscarPorId: vi.fn(buscar),
    buscarConRefs: vi.fn(buscar),
    buscarPorSku: vi.fn(async (sku: string, excluirId?: string) =>
      filas.find((f) => f.sku === sku && f.id !== excluirId) ?? null,
    ),
    buscarAutomaticoDeInventario: vi.fn(
      async (productoId: string) =>
        filas.find((f) => f.inventoryProductId === productoId && f.autoFromInventory) ?? null,
    ),
    buscarManualDeInventarioOSku: vi.fn(
      async (productoId: string, sku: string) =>
        filas.find((f) => !f.autoFromInventory && (f.inventoryProductId === productoId || f.sku === sku)) ?? null,
    ),
    crear: vi.fn(async (nuevo: Partial<ProductoVendibleData>) => {
      const id = nuevoIdDePrueba();
      const fila = { recipe: [], packaging: [], ...nuevo, id, _id: id } as ProductoVendibleData;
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
      return fila as unknown as ProductoVendibleData;
    }),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((f) => f.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
  };
}
