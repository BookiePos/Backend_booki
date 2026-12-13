import { vi } from 'vitest';
import {
  AsientoYaReversadoError,
  OrigenVivoDuplicadoError,
  type AsientoData,
  type CuentaContable,
  type CuentaSemilla,
  type NuevoAsiento,
} from '../domain/asiento';
import type { AsientoRepository } from '../domain/repositories/asiento.repository';
import type { CuentaContableRepository } from '../domain/repositories/cuenta-contable.repository';
import { ACC, SEED_ACCOUNTS } from '../domain/ledger.constants';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

/** Cuentas en memoria. Sin argumentos, arranca con todo el plan base. */
export function cuentasEnMemoria(inicial: CuentaSemilla[] = [...SEED_ACCOUNTS]) {
  const filas: CuentaContable[] = [];
  const poner = (c: CuentaSemilla, system: boolean) => {
    const id = nuevoIdDePrueba();
    filas.push({ id, _id: id, code: c.code, name: c.name, type: c.type, system, active: true });
  };
  inicial.forEach((c) => poner(c, true));
  const repo = {
    filas,
    asegurarPlanBase: vi.fn(async (plan: readonly CuentaSemilla[]) => {
      for (const c of plan) if (!filas.some((f) => f.code === c.code)) poner(c, true);
    }),
    listar: vi.fn(async () => [...filas].sort((a, b) => a.code.localeCompare(b.code))),
    buscarPorCodigos: vi.fn(async (codigos: readonly string[]) => filas.filter((f) => codigos.includes(f.code))),
    existe: vi.fn(async (codigo: string) => filas.some((f) => f.code === codigo)),
    crear: vi.fn(async (c: { code: string; name: string; type: CuentaContable['type']; system: boolean }) => {
      poner(c, c.system);
      return filas[filas.length - 1]!;
    }),
  };
  return repo satisfies CuentaContableRepository & { filas: CuentaContable[] };
}

/** Un asiento completo para sembrar en el libro en memoria. */
export function asientoDePrueba(campos: Partial<AsientoData> = {}): AsientoData {
  const id = campos.id ?? nuevoIdDePrueba();
  return {
    id,
    _id: id,
    number: 'AS-000001',
    date: '2026-10-01',
    sourceType: 'sale',
    sourceId: 'venta-1',
    lines: [
      { accountCode: ACC.CAJA, accountName: 'Caja', debit: 10_000, credit: 0 },
      { accountCode: ACC.INGRESOS_VENTAS, accountName: 'Ingresos', debit: 0, credit: 10_000 },
    ],
    totalDebit: 10_000,
    totalCredit: 10_000,
    reversalOf: null,
    reversedBy: null,
    ...campos,
  };
}

/**
 * Libro en memoria con las reglas observables del de Mongo: consecutivo AS-n,
 * un solo asiento vivo por origen y una sola reversa por asiento. Sin actualizar
 * ni borrar, igual que el repositorio real.
 */
export function asientosEnMemoria(inicial: AsientoData[] = []) {
  const filas: AsientoData[] = [...inicial];
  let consecutivo = filas.length;
  const vivo = (f: AsientoData) => !f.reversalOf && !f.reversedBy;
  const guardar = (a: NuevoAsiento, reversalOf: string | null): AsientoData => {
    const id = nuevoIdDePrueba();
    const fila: AsientoData = {
      ...a,
      id,
      _id: id,
      number: `AS-${String(++consecutivo).padStart(6, '0')}`,
      reversalOf,
      reversedBy: null,
    };
    filas.push(fila);
    return fila;
  };
  const repo = {
    filas,
    registrar: vi.fn(async (a: NuevoAsiento) => {
      if (a.sourceId && filas.some((f) => vivo(f) && f.sourceType === a.sourceType && f.sourceId === a.sourceId)) {
        throw new OrigenVivoDuplicadoError();
      }
      return guardar(a, null);
    }),
    reversar: vi.fn(async (originalId: string, contra: NuevoAsiento) => {
      const original = filas.find((f) => f.id === originalId)!;
      const existente = filas.find((f) => f.reversalOf === originalId);
      if (existente) {
        if (!original.reversedBy) original.reversedBy = existente.id;
        throw new AsientoYaReversadoError();
      }
      const creada = guardar(contra, originalId);
      original.reversedBy = creada.id;
      return creada;
    }),
    buscarPorId: vi.fn(async (id: string) => filas.find((f) => f.id === id) ?? null),
    buscarVivoPorOrigen: vi.fn(
      async (sourceType: string, sourceId: string) =>
        filas.find((f) => vivo(f) && f.sourceType === sourceType && f.sourceId === sourceId) ?? null,
    ),
    listar: vi.fn(async () => [...filas]),
    renglonesDeOrigenes: vi.fn(
      async (rango: { from: string; to: string }, origenes: readonly string[], cuenta: string) =>
        filas
          .filter(
            (f) =>
              f.date >= rango.from &&
              f.date <= rango.to &&
              origenes.includes(f.sourceType) &&
              f.lines.some((l) => l.accountCode === cuenta),
          )
          .flatMap((f) => f.lines),
    ),
    totalesPorCuenta: vi.fn(async () => []),
    totalesPorCuentaYSede: vi.fn(async () => []),
    aniosConMovimiento: vi.fn(async () => []),
  };
  return repo satisfies AsientoRepository & { filas: AsientoData[] };
}
