import { vi } from 'vitest';
import type { DatosEmisor } from '../../einvoicing/domain/emisor-fiscal';
import {
  EmisorDuplicadoError,
  SedeCodigoDuplicadoError,
  type CambiosSede,
  type NuevaSede,
  type SedeData,
} from '../domain/sede';
import type { EmisorDeSede, EmisorDeSedeRepository } from '../domain/repositories/emisor-de-sede.repository';
import type { SedeRepository } from '../domain/repositories/sede.repository';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

/** Una sede completa para sembrar en el repositorio en memoria. */
export function sedeDePrueba(campos: Partial<SedeData> = {}): SedeData {
  const id = campos.id ?? nuevoIdDePrueba();
  return { id, _id: id, code: 'A', name: 'Centro', active: true, ...campos };
}

/** Repositorio de sedes en memoria con las mismas reglas observables del de Mongo. */
export function sedesEnMemoria(inicial: SedeData[] = []) {
  const filas: SedeData[] = [...inicial];
  const repo = {
    filas,
    nuevoId: vi.fn(() => nuevoIdDePrueba()),
    listar: vi.fn(async (scope?: string[] | null) =>
      filas.filter((s) => !scope || scope.includes(s.id)).sort((a, b) => a.code.localeCompare(b.code)),
    ),
    buscarPorId: vi.fn(async (id: string) => filas.find((s) => s.id === id) ?? null),
    contar: vi.fn(async () => filas.length),
    contarActivas: vi.fn(async () => filas.filter((s) => s.active !== false).length),
    listarParaChequeoFiscal: vi.fn(async (scope?: string[] | null) =>
      filas.filter((s) => !scope || scope.includes(s.id)),
    ),
    listarConNitSalvo: vi.fn(async (sedeId: string) => filas.filter((s) => s.id !== sedeId && s.nit)),
    crear: vi.fn(async (id: string, datos: NuevaSede) => {
      if (filas.some((s) => s.code === datos.code)) throw new SedeCodigoDuplicadoError(datos.code);
      const sede = { active: true, ...datos, id, _id: id } as SedeData;
      filas.push(sede);
      return sede;
    }),
    guardar: vi.fn(async (id: string, cambios: CambiosSede) => {
      const i = filas.findIndex((s) => s.id === id);
      if (i < 0) return null;
      const actual = filas[i]!;
      const nueva = { ...actual, ...cambios } as SedeData;
      if (filas.some((s) => s.id !== id && s.code === nueva.code)) throw new SedeCodigoDuplicadoError(nueva.code);
      filas[i] = nueva;
      return nueva;
    }),
    guardarResolucion: vi.fn(async () => undefined),
    idsDelEmisor: vi.fn(async (emisorId: string) => filas.filter((s) => s.emisorId === emisorId).map((s) => s.id)),
    enlazarEmisor: vi.fn(async (sedeId: string, emisorId: string) => {
      const s = filas.find((x) => x.id === sedeId);
      if (s) s.emisorId = emisorId;
    }),
  };
  return repo satisfies SedeRepository & { filas: SedeData[] };
}

/** Repositorio de emisores en memoria. */
export function emisoresEnMemoria(inicial: EmisorDeSede[] = []) {
  const filas: EmisorDeSede[] = [...inicial];
  const repo = {
    filas,
    buscarPorId: vi.fn(async (id: string) => filas.find((e) => e.id === id) ?? null),
    buscarPorNit: vi.fn(async (nitNorm: string) => filas.find((e) => e.nitNorm === nitNorm) ?? null),
    // Lo creado lleva SOLO lo que se le pasa: ni habilitado ni credenciales.
    crear: vi.fn(async (datos: DatosEmisor) => {
      if (filas.some((e) => e.nitNorm === datos.nitNorm)) throw new EmisorDuplicadoError();
      const e = { ...datos, id: nuevoIdDePrueba() } as EmisorDeSede;
      filas.push(e);
      return e;
    }),
    actualizarDatos: vi.fn(async (id: string, nitNorm: string, poner: Partial<DatosEmisor>, quitar: readonly string[]) => {
      const e = filas.find((x) => x.id === id && x.nitNorm === nitNorm);
      if (!e) return;
      Object.assign(e, poner);
      for (const k of quitar) delete (e as unknown as Record<string, unknown>)[k];
    }),
  };
  return repo satisfies EmisorDeSedeRepository & { filas: EmisorDeSede[] };
}
