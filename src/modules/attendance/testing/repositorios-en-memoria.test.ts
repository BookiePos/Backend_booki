import { vi } from 'vitest';
import type { AsistenciaData, ClaveAsistencia, ValoresAsistencia } from '../domain/asistencia';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, 'a');

/**
 * Repositorio de asistencia en memoria para las pruebas de servicio. `fijar`
 * crea o reemplaza la marca de la clave, como el upsert de Mongo. Las filas
 * quedan en `filas` para sembrar y leer el estado.
 */
export function asistenciaEnMemoria(iniciales: Partial<AsistenciaData>[] = []) {
  const filas: AsistenciaData[] = iniciales.map((a) => {
    const id = a.id ?? nuevoIdDePrueba();
    return { hours: 0, employeeName: 'Empleado', ...a, id, _id: id } as AsistenciaData;
  });
  const coincide = (f: AsistenciaData, c: ClaveAsistencia) =>
    f.sedeId === c.sedeId && f.employeeId === c.employeeId && f.workDate === c.workDate;
  return {
    filas,
    listarDelDia: vi.fn(async (sedeId: string, workDate: string) =>
      filas.filter((f) => f.sedeId === sedeId && f.workDate === workDate),
    ),
    buscar: vi.fn(async (c: ClaveAsistencia) => filas.find((f) => coincide(f, c)) ?? null),
    fijar: vi.fn(async (c: ClaveAsistencia, v: ValoresAsistencia) => {
      let fila = filas.find((f) => coincide(f, c));
      if (!fila) {
        const id = nuevoIdDePrueba();
        fila = { ...c, id, _id: id } as AsistenciaData;
        filas.push(fila);
      }
      Object.assign(fila, v);
      return fila;
    }),
    resumir: vi.fn(async () => []),
    listarTurnos: vi.fn(async () => []),
  };
}
