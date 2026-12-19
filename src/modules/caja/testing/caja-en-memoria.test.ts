import { vi } from 'vitest';
import {
  CajaYaAbiertaError,
  type MovimientoCaja,
  type NuevaSesionCaja,
  type NuevoMovimientoCaja,
  type SesionCaja,
  type VentaDelTurno,
} from '../domain/caja';
import type { SesionCajaRepository } from '../domain/repositories/sesion-caja.repository';
import type { MovimientoCajaRepository } from '../domain/repositories/movimiento-caja.repository';
import type { VentasDelTurnoRepository } from '../domain/repositories/ventas-del-turno.repository';
import { sedeDePrueba } from '../../sedes/testing/repositorios-en-memoria.test';
import type { SedeData } from '../../sedes/domain/sede';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

/** Un turno de caja completo (abierto por omisión) para sembrar en los dobles. */
export function sesionDePrueba(campos: Partial<SesionCaja> = {}): SesionCaja {
  const id = campos.id ?? nuevoIdDePrueba();
  return {
    id,
    _id: id,
    sedeId: nuevoIdDePrueba(),
    status: 'open',
    openingAmount: 100_000,
    openedById: 'u1',
    openedByEmail: 'caja@x.co',
    openedAt: new Date(),
    ...campos,
  };
}

/**
 * Turnos con las reglas observables del repositorio de Mongo. `leer` entrega
 * las filas vigentes de cada consulta, así una prueba cambia el turno
 * reasignando una variable.
 */
export function sesionesEnMemoria(leer: () => SesionCaja[] = () => []) {
  const dentro = (s: SesionCaja, sedeIds: readonly string[] | null) => !sedeIds || sedeIds.includes(s.sedeId);
  return {
    buscarAbierta: vi.fn(async (sedeId: string) => leer().find((s) => s.status === 'open' && s.sedeId === sedeId) ?? null),
    buscarPorId: vi.fn(async (id: string) => leer().find((s) => s.id === id) ?? null),
    agregarNotaOffline: vi.fn(async (id: string, nota: string) => {
      const s = leer().find((x) => x.id === id);
      if (s) s.offlineNotes = [...(s.offlineNotes ?? []), nota];
    }),
    abrir: vi.fn(async (n: NuevaSesionCaja): Promise<SesionCaja> => {
      const id = nuevoIdDePrueba();
      return { ...n, id, _id: id, status: 'open' };
    }),
    cerrar: vi.fn(async (id: string, cierre: object): Promise<SesionCaja> => ({
      ...leer().find((s) => s.id === id)!,
      ...cierre,
      status: 'closed',
    })),
    listarDelDia: vi.fn(async (sedeIds: readonly string[]) => leer().filter((s) => dentro(s, sedeIds))),
    listarAbiertas: vi.fn(async (sedeIds: readonly string[] | null) =>
      leer().filter((s) => s.status === 'open' && dentro(s, sedeIds)),
    ),
    listarCerradas: vi.fn(async (_rango: unknown, sedeIds: readonly string[] | null) =>
      leer().filter((s) => s.status === 'closed' && dentro(s, sedeIds)),
    ),
    historial: vi.fn(async (sedeId: string) => {
      const rows = leer().filter((s) => s.sedeId === sedeId);
      return { total: rows.length, rows };
    }),
  } satisfies SesionCajaRepository;
}

/** Movimientos del turno: `leer` entrega los que ya existen. */
export function movimientosEnMemoria(leer: () => Partial<MovimientoCaja>[] = () => []) {
  return {
    registrar: vi.fn(async (m: NuevoMovimientoCaja): Promise<MovimientoCaja> => {
      const id = nuevoIdDePrueba();
      return { ...m, id, _id: id };
    }),
    listarDeSesion: vi.fn(async () => leer() as MovimientoCaja[]),
  } satisfies MovimientoCajaRepository;
}

/** Ventas completadas del turno y cuentas abiertas de la sede. */
export function ventasEnMemoria(
  leerVentas: () => Partial<VentaDelTurno>[] = () => [],
  leerCuentasAbiertas: () => number = () => 0,
) {
  return {
    completadas: vi.fn(async () => leerVentas() as VentaDelTurno[]),
    contarCuentasAbiertas: vi.fn(async () => leerCuentasAbiertas()),
  } satisfies VentasDelTurnoRepository;
}

/** `SedesService.list` de mentira: respeta el alcance por ids, como el real. */
export function sedesParaCaja(sedes: SedeData[] = []) {
  return {
    list: vi.fn(async (scope?: string[] | null) => sedes.filter((s) => !scope || scope.includes(s.id))),
  };
}

export { sedeDePrueba, CajaYaAbiertaError };
