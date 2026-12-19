/* eslint-disable @typescript-eslint/no-explicit-any -- los fakes de cuentas son genéricos sobre CxP y CxC */
import { vi } from 'vitest';
import { FinanceService } from '../application/finance.service';
import {
  RegistroDuplicadoError,
  type AbonoCondicionado,
  type CategoriaFinanzasData,
  type CuentaCobrarData,
  type CuentaPagarData,
  type CuentaTesoreriaData,
  type GastoData,
  type GastoParaResultados,
  type GastoRecurrenteData,
  type MovimientoTesoreriaData,
  type PresupuestoData,
} from '../domain/finanzas';
import type { CuentaCobrarRepository } from '../domain/repositories/cuenta-cobrar.repository';
import type { CuentaPagarRepository } from '../domain/repositories/cuenta-pagar.repository';
import type { SedeData } from '../../sedes/domain/sede';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

const conId = <T extends object>(campos: T, id?: string) => {
  const i = id ?? nuevoIdDePrueba();
  return { id: i, _id: i, ...campos };
};

/** Una sede mínima (solo lo fiscal) para el listado de `SedesService`. */
export const sedeFiscal = (id: string, campos: Partial<SedeData> = {}): SedeData =>
  ({ id, _id: id, code: 'A', name: 'Centro', active: true, ...campos }) as SedeData;

/** `SedesService.list` de mentira. */
export const sedesParaFinanzas = (sedes: SedeData[] = []) => ({
  list: vi.fn(async () => sedes),
});

/** Un gasto completo para sembrar en el repositorio en memoria. */
export function gastoDePrueba(campos: Partial<GastoData> = {}): GastoData {
  return conId(
    {
      sedeId: nuevoIdDePrueba(),
      categoryId: nuevoIdDePrueba(),
      categoryName: 'Servicios',
      concept: 'Internet',
      amount: 100_000,
      taxAmount: 0,
      withholdingAmount: 0,
      date: '2026-10-10',
      status: 'paid' as const,
      recurring: false,
      createdByEmail: 'duena@bookipos.local',
      ...campos,
    },
    campos.id,
  ) as GastoData;
}

/** Una cuenta por pagar (o por cobrar) abierta, para sembrar. */
export function cuentaDePrueba<T extends CuentaPagarData | CuentaCobrarData = CuentaPagarData>(
  amount: number,
  paidAmount = 0,
  campos: Partial<T> = {},
): T {
  return conId(
    {
      sedeId: nuevoIdDePrueba(),
      supplierName: 'Distribuidora',
      customerName: 'Cliente',
      docNumber: 'FC-001',
      issueDate: '2026-09-01',
      dueDate: '2026-10-01',
      amount,
      paidAmount,
      status: paidAmount > 0 ? 'partial' : 'open',
      payments: [],
      ajustes: [],
      createdByEmail: 'tesorera@bookipos.local',
      ...campos,
    },
    campos.id,
  ) as unknown as T;
}

/** Categorías: `leer` entrega las vigentes. */
export function categoriasEnMemoria(leer: () => CategoriaFinanzasData[] = () => []) {
  return {
    contarDelSistema: vi.fn(async () => leer().filter((c) => c.system).length),
    sembrar: vi.fn(async () => undefined),
    listar: vi.fn(async () => leer()),
    buscarPorId: vi.fn(async (id: string) => leer().find((c) => c.id === id) ?? null),
    crear: vi.fn(async (n: object) => conId(n) as unknown as CategoriaFinanzasData),
    actualizar: vi.fn(async (id: string, cambios: object) => {
      const c = leer().find((x) => x.id === id);
      return c ? ({ ...c, ...stripUndefined(cambios) } as CategoriaFinanzasData) : null;
    }),
  };
}

export function categoriaDePrueba(campos: Partial<CategoriaFinanzasData> = {}): CategoriaFinanzasData {
  return conId(
    { name: 'Servicios', kind: 'expense' as const, system: false, active: true, ...campos },
    campos.id,
  ) as CategoriaFinanzasData;
}

const stripUndefined = (o: object) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/**
 * Gastos con las reglas observables del repositorio de Mongo: el índice único
 * (plantilla, ocurrencia) lanza `RegistroDuplicadoError`. `filas` se puede
 * leer y sembrar desde la prueba.
 */
export function gastosEnMemoria(inicial: GastoData[] = []) {
  const filas: GastoData[] = [...inicial];
  const enSedes = (sedeId: string, sedeIds?: readonly string[] | null) => !sedeIds || sedeIds.includes(sedeId);
  return {
    filas,
    listar: vi.fn(async (f: { sedeIds?: readonly string[] | null; desde?: string; hasta?: string; estado?: string }) =>
      filas.filter(
        (g) =>
          enSedes(g.sedeId, f.sedeIds) &&
          (!f.desde || g.date >= f.desde) &&
          (!f.hasta || g.date <= f.hasta) &&
          (!f.estado || g.status === f.estado),
      ),
    ),
    buscarPorId: vi.fn(async (id: string) => filas.find((g) => g.id === id) ?? null),
    crear: vi.fn(async (n: Partial<GastoData> & { sedeId: string }) => {
      if (
        n.recurringTemplateId &&
        filas.some((g) => g.recurringTemplateId === n.recurringTemplateId && g.recurringPeriod === n.recurringPeriod)
      ) {
        throw new RegistroDuplicadoError();
      }
      const gasto = gastoDePrueba({ taxAmount: 0, withholdingAmount: 0, recurring: false, status: 'paid', ...n });
      filas.push(gasto);
      return gasto;
    }),
    actualizar: vi.fn(async (id: string, cambios: object) => {
      const i = filas.findIndex((g) => g.id === id);
      if (i < 0) return null;
      const c = { ...cambios } as Record<string, unknown>;
      if (c.supplierId === null) c.supplierId = undefined;
      filas[i] = { ...filas[i]!, ...stripUndefined(c) } as GastoData;
      return filas[i]!;
    }),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((g) => g.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
    listarParaResultados: vi.fn(
      async (f: { desde: string; hasta: string; sedeIds: readonly string[] | null; categoriaId?: string }) =>
        filas.filter(
          (g) =>
            g.date >= f.desde &&
            g.date <= f.hasta &&
            enSedes(g.sedeId, f.sedeIds) &&
            (!f.categoriaId || g.categoryId === f.categoriaId),
        ) as GastoParaResultados[],
    ),
    listarRecurrentes: vi.fn(async (f: { desde: string; hasta: string; sedeIds: readonly string[] | null }) =>
      filas.filter((g) => g.recurring && g.date >= f.desde && g.date <= f.hasta && enSedes(g.sedeId, f.sedeIds)),
    ),
  };
}

/** Plantillas recurrentes. */
export function recurrentesEnMemoria(inicial: GastoRecurrenteData[] = []) {
  const filas = [...inicial];
  return {
    filas,
    listar: vi.fn(async () => filas),
    listarActivas: vi.fn(async (f: { soloAutomaticas?: boolean; sedeIds?: readonly string[] | null }) =>
      filas.filter(
        (t) =>
          t.active &&
          (!f.soloAutomaticas || t.autoGenerate) &&
          (!f.sedeIds || f.sedeIds.includes(t.sedeId)),
      ),
    ),
    buscarPorId: vi.fn(async (id: string) => filas.find((t) => t.id === id) ?? null),
    crear: vi.fn(async (n: object) => conId(n) as unknown as GastoRecurrenteData),
    actualizar: vi.fn(async (id: string, cambios: object) => {
      const i = filas.findIndex((t) => t.id === id);
      if (i < 0) return null;
      filas[i] = { ...filas[i]!, ...stripUndefined(cambios) } as GastoRecurrenteData;
      return filas[i]!;
    }),
    eliminar: vi.fn(async () => undefined),
  };
}

/**
 * Cuentas por pagar o por cobrar con el abono atómico condicionado de Mongo:
 * solo casa si la cuenta no está anulada y su abonado sigue siendo el leído.
 * `enBase` simula el estado real cuando otro proceso la cambió tras la lectura.
 */
export function cuentasEnMemoria<T extends CuentaPagarData | CuentaCobrarData>(inicial: T[] = []) {
  const filas = [...inicial];
  const repo = {
    filas,
    /** Estado real en la base si difiere del leído. */
    enBase: undefined as T | undefined,
    listar: vi.fn(async (f: { sedeIds?: readonly string[] | null; estado?: string }) =>
      filas.filter((c) => (!f.sedeIds || f.sedeIds.includes(c.sedeId)) && (!f.estado || c.status === f.estado)),
    ),
    buscarPorId: vi.fn(async (id: string) => {
      const c = filas.find((x) => x.id === id);
      return c ? ({ ...c, payments: [...c.payments] } as T) : null;
    }),
    crear: vi.fn(async (n: object) => {
      const c = conId({ payments: [], ajustes: [], ...n }) as unknown as T;
      filas.push(c);
      return c;
    }),
    abonar: vi.fn(async (id: string, condicion: AbonoCondicionado) => {
      const actual = repo.enBase ?? filas.find((c) => c.id === id);
      if (!actual) return null;
      if (actual.status === 'void' || actual.paidAmount !== condicion.paidAmountLeido) return null;
      actual.payments.push(condicion.abono);
      actual.paidAmount += condicion.abono.amount;
      actual.status = condicion.estado as T['status'];
      return actual;
    }),
    listarVivas: vi.fn(async (sedeIds: readonly string[] | null) =>
      filas.filter(
        (c) => (c.status === 'open' || c.status === 'partial') && (!sedeIds || sedeIds.includes(c.sedeId)),
      ),
    ),
    // ── Fiado de una venta y descuentos a la cartera (solo cuentas por cobrar) ──
    buscarDeVenta: vi.fn(async (ventaId: string) => (filas as any[]).find((c) => c.saleId === ventaId) ?? null),
    buscarNoAnuladaDeVenta: vi.fn(
      async (ventaId: string) => (filas as any[]).find((c) => c.saleId === ventaId && c.status !== 'void') ?? null,
    ),
    anularSiSinAbonos: vi.fn(async (ventaId: string) => {
      const c = (filas as any[]).find((x) => x.saleId === ventaId && x.status === 'open' && x.paidAmount === 0);
      if (!c) return false;
      c.status = 'void';
      return true;
    }),
    reabrirAnulada: vi.fn(async (ventaId: string) => {
      const c = (filas as any[]).find((x) => x.saleId === ventaId && x.status === 'void' && x.paidAmount === 0);
      if (c) c.status = 'open';
    }),
    listarAbiertasDeCliente: vi.fn(async (clienteId: string) =>
      (filas as any[]).filter((c) => c.customerId === clienteId && ['open', 'partial'].includes(c.status)),
    ),
    listarConAjuste: vi.fn(async (returnId: string, clienteId?: string) =>
      (filas as any[]).filter(
        (c) => (!clienteId || c.customerId === clienteId) && (c.ajustes ?? []).some((a: any) => a.returnId === returnId),
      ),
    ),
    descontar: vi.fn(async (cuenta: { id: string; amount: number; paidAmount: number }, ajuste: any, estado: string) => {
      const c = (filas as any[]).find((x) => x.id === cuenta.id);
      if (!c || c.status === 'void' || c.amount !== cuenta.amount || c.paidAmount !== cuenta.paidAmount) return null;
      c.amount -= ajuste.amount;
      c.ajustes = [...(c.ajustes ?? []), ajuste];
      c.status = estado;
      return c;
    }),
    revertirAjuste: vi.fn(async (donde: { cuentaId?: string; ventaId?: string }, returnId: string, abono: number) => {
      const c = (filas as any[]).find(
        (x) =>
          (donde.cuentaId ? x.id === donde.cuentaId : x.saleId === donde.ventaId) &&
          (x.ajustes ?? []).some((a: any) => a.returnId === returnId),
      );
      if (!c) return null;
      c.amount += abono;
      c.ajustes = c.ajustes.filter((a: any) => a.returnId !== returnId);
      return c;
    }),
    fijarEstado: vi.fn(async (id: string, estado: string) => {
      const c = filas.find((x) => x.id === id);
      if (c) c.status = estado as T['status'];
    }),
  };
  return repo as typeof repo & (CuentaPagarRepository | CuentaCobrarRepository);
}

/** Cuentas de tesorería. */
export function cuentasTesoreriaEnMemoria(inicial: CuentaTesoreriaData[] = []) {
  const filas = [...inicial];
  return {
    filas,
    listar: vi.fn(async (sedeIds: readonly string[] | null) =>
      filas.filter((c) => !sedeIds || !c.sedeId || sedeIds.includes(c.sedeId)),
    ),
    listarActivasPorLlave: vi.fn(async (llave: string) =>
      filas.filter((c) => c.active && (c.autoMethods as string[]).includes(llave)),
    ),
    buscarPorId: vi.fn(async (id: string) => filas.find((c) => c.id === id) ?? null),
    crear: vi.fn(async (n: object) => conId(n) as unknown as CuentaTesoreriaData),
    actualizar: vi.fn(async (id: string, cambios: object) => {
      const i = filas.findIndex((c) => c.id === id);
      if (i < 0) return null;
      filas[i] = { ...filas[i]!, ...stripUndefined(cambios) } as CuentaTesoreriaData;
      return filas[i]!;
    }),
  };
}

/** Movimientos de tesorería, con el índice único parcial de los automáticos. */
export function movimientosTesoreriaEnMemoria(inicial: MovimientoTesoreriaData[] = []) {
  const filas = [...inicial];
  return {
    filas,
    listarDeCuenta: vi.fn(async (cuentaId: string) => filas.filter((m) => m.accountId === cuentaId)),
    resumenDeCuenta: vi.fn(async (cuentaId: string) => filas.filter((m) => m.accountId === cuentaId)),
    crear: vi.fn(async (n: Partial<MovimientoTesoreriaData> & { accountId: string }) => {
      if (n.auto && n.sourceId && filas.some((m) => m.auto && m.sourceType === n.sourceType && m.sourceId === n.sourceId)) {
        throw new RegistroDuplicadoError();
      }
      const m = conId({ reconciled: false, sourceType: 'manual' as const, auto: false, ...n }) as unknown as MovimientoTesoreriaData;
      filas.push(m);
      return m;
    }),
    fijarConciliados: vi.fn(async (cuentaId: string, ids: readonly string[]) => {
      for (const m of filas) if (m.accountId === cuentaId) m.reconciled = ids.includes(m.id);
    }),
    eliminarAutomaticos: vi.fn(async () => undefined),
  };
}

/** Presupuestos. */
export function presupuestosEnMemoria(inicial: PresupuestoData[] = []) {
  const filas = [...inicial];
  return {
    filas,
    listar: vi.fn(async () => filas),
    buscarPorId: vi.fn(async (id: string) => filas.find((p) => p.id === id) ?? null),
    crear: vi.fn(async (n: object) => conId(n) as unknown as PresupuestoData),
    actualizar: vi.fn(async (id: string, cambios: object) => {
      const i = filas.findIndex((p) => p.id === id);
      if (i < 0) return null;
      filas[i] = { ...filas[i]!, ...stripUndefined(cambios) } as PresupuestoData;
      return filas[i]!;
    }),
    eliminar: vi.fn(async () => undefined),
  };
}

/** Las dependencias de `FinanceService`, por nombre (en el orden del constructor). */
export interface DependenciasFinanzas {
  categories: unknown;
  expenses: unknown;
  payables: unknown;
  recurring: unknown;
  receivables: unknown;
  accounts: unknown;
  movements: unknown;
  budgets: unknown;
  sales: unknown;
  products: unknown;
  runs: unknown;
  caja: unknown;
  customers: unknown;
  ledgerPosting: unknown;
  treasuryPosting: unknown;
  params: unknown;
  sedes: unknown;
  businesses: unknown;
  ledger: unknown;
}

/** Arma el servicio con lo que la prueba pase; el resto va como objetos vacíos. */
export function armarFinanceService(deps: Partial<DependenciasFinanzas> = {}): FinanceService {
  const d = {
    categories: {},
    expenses: {},
    payables: {},
    recurring: {},
    receivables: {},
    accounts: {},
    movements: {},
    budgets: {},
    sales: {},
    products: {},
    runs: {},
    caja: {},
    customers: {},
    ledgerPosting: {},
    treasuryPosting: {},
    params: {},
    sedes: sedesParaFinanzas(),
    businesses: { findById: async () => null },
    ledger: {},
    ...deps,
  };
  return new FinanceService(
    d.categories as never,
    d.expenses as never,
    d.payables as never,
    d.recurring as never,
    d.receivables as never,
    d.accounts as never,
    d.movements as never,
    d.budgets as never,
    d.sales as never,
    d.products as never,
    d.runs as never,
    d.caja as never,
    d.customers as never,
    d.ledgerPosting as never,
    d.treasuryPosting as never,
    d.params as never,
    d.sedes as never,
    d.businesses as never,
    d.ledger as never,
  );
}
