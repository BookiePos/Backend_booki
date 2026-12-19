import { vi } from 'vitest';
import type { CargoData, EmpleadoData } from '../domain/empleado';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, 'e');

/** Aplica los cambios como el repositorio de Mongo: `undefined` = no tocar, `null` = quitar. */
function aplicar<T extends object>(fila: T, cambios: Record<string, unknown>): T {
  const f = fila as Record<string, unknown>;
  for (const [k, v] of Object.entries(cambios)) {
    if (v === undefined) continue;
    if (v === null) delete f[k];
    else f[k] = v;
  }
  return fila;
}

/**
 * Repositorio de empleados en memoria para las pruebas de servicio. Las filas
 * quedan en `filas` para sembrar y leer el estado.
 */
export function empleadosEnMemoria(iniciales: Partial<EmpleadoData>[] = []) {
  // Las filas sembradas son los mismos objetos que se pasan: el repositorio las
  // muta, así que la prueba puede leer su propio objeto después.
  const filas: EmpleadoData[] = iniciales.map((e) => {
    const id = e.id ?? nuevoIdDePrueba();
    const defecto = {
      docType: 'CC',
      docNumber: '1020304050',
      firstName: 'Ana',
      lastName: 'Pérez',
      contractType: 'indefinido',
      documents: [],
      status: 'activo',
    };
    for (const [k, v] of Object.entries(defecto)) if (!(k in e)) (e as Record<string, unknown>)[k] = v;
    return Object.assign(e, { id, _id: id }) as EmpleadoData;
  });
  return {
    filas,
    listar: vi.fn(async (sedeIds: readonly string[] | null) =>
      filas.filter((f) => !sedeIds || (!!f.sedeId && sedeIds.includes(f.sedeId))),
    ),
    buscarPorId: vi.fn(async (id: string) => filas.find((f) => f.id === id) ?? null),
    buscarPorIds: vi.fn(async (ids: readonly string[]) => filas.filter((f) => ids.includes(f.id))),
    listarNominables: vi.fn(async (_periodo: unknown, sedeId?: string) =>
      filas.filter((f) => (!sedeId || f.sedeId === sedeId) && (f.salary ?? 0) > 0),
    ),
    listarIdsDeSedes: vi.fn(async (sedeIds: readonly string[]) =>
      filas.filter((f) => !!f.sedeId && sedeIds.includes(f.sedeId)).map((f) => f.id),
    ),
    marcarRetiro: vi.fn(async (id: string, fecha: string) => {
      const fila = filas.find((f) => f.id === id);
      if (fila) Object.assign(fila, { terminationDate: fecha, status: 'retirado' });
    }),
    listarActivosDeSede: vi.fn(async (sedeId: string) =>
      filas.filter((f) => f.sedeId === sedeId && f.status === 'activo'),
    ),
    listarActivosResumen: vi.fn(async () =>
      filas.filter((f) => f.status === 'activo').map((f) => ({
        _id: f.id,
        firstName: f.firstName,
        lastName: f.lastName,
        docNumber: f.docNumber,
      })),
    ),
    crear: vi.fn(async (cambios: Record<string, unknown>) => {
      const id = nuevoIdDePrueba();
      const fila = aplicar(
        { id, _id: id, docType: 'CC', contractType: 'indefinido', documents: [], status: 'activo' } as unknown as EmpleadoData,
        cambios,
      );
      filas.push(fila);
      return fila;
    }),
    actualizar: vi.fn(async (id: string, cambios: Record<string, unknown>) => {
      const fila = filas.find((f) => f.id === id);
      return fila ? aplicar(fila, cambios) : null;
    }),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((f) => f.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
  };
}

/** Repositorio de cargos en memoria. */
export function cargosEnMemoria(iniciales: Partial<CargoData>[] = []) {
  const filas: CargoData[] = iniciales.map((c) => {
    const id = c.id ?? nuevoIdDePrueba();
    return { name: 'Cargo', active: true, ...c, id, _id: id } as CargoData;
  });
  return {
    filas,
    listar: vi.fn(async (incluirInactivos: boolean) => filas.filter((f) => incluirInactivos || f.active)),
    buscarPorId: vi.fn(async (id: string) => filas.find((f) => f.id === id) ?? null),
    crear: vi.fn(async (nuevo: Record<string, unknown>) => {
      const id = nuevoIdDePrueba();
      const fila = { active: true, ...nuevo, id, _id: id } as unknown as CargoData;
      filas.push(fila);
      return fila;
    }),
    actualizar: vi.fn(async (id: string, cambios: Record<string, unknown>) => {
      const fila = filas.find((f) => f.id === id);
      return fila ? aplicar(fila, cambios) : null;
    }),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((f) => f.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
  };
}
