/* eslint-disable @typescript-eslint/no-explicit-any */
import { vi } from 'vitest';
import { DEFAULT_PAYROLL_SETTINGS } from '../domain/payroll.constants';
import type {
  ColillaData,
  CorridaData,
  DeduccionData,
  LiquidacionData,
  NovedadData,
  PagoPrestacionData,
  ParametrosNominaData,
  QuincenaData,
} from '../domain/nomina';

let secuencia = 0;
/** Ids de 24 hex, como los de Mongo, únicos dentro de la corrida y crecientes. */
export const nuevoIdDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

type Fila = Record<string, any>;

const copia = <T>(x: T): T => (x === null || x === undefined || typeof x !== 'object' ? x : structuredClone(x));

/**
 * Las lecturas de una base devuelven una copia, no la fila viva: así una
 * prueba de concurrencia ve lo mismo que vería con Mongo (una foto). Las filas
 * siguen en `filas` para sembrar y leer el estado.
 */
function conCopias<T extends object>(repo: T): T {
  for (const v of Object.values(repo)) {
    const fn = v as { getMockImplementation?: () => ((...a: unknown[]) => Promise<unknown>) | undefined; mockImplementation?: (f: unknown) => void };
    const impl = typeof v === 'function' ? fn.getMockImplementation?.() : undefined;
    if (impl) fn.mockImplementation!(async (...a: unknown[]) => copia(await impl(...a)));
  }
  return repo;
}

/** Asigna lo que trae `cambios` (los `undefined` no cuentan, como el repositorio de Mongo). */
const asignar = <T extends object>(fila: T, cambios: Record<string, unknown>): T => {
  for (const [k, v] of Object.entries(cambios)) if (v !== undefined) (fila as Fila)[k] = v;
  return fila;
};

/**
 * Siembra una fila: el MISMO objeto pasado queda como fila (el repositorio lo
 * muta), así la prueba puede leer su propio objeto después.
 */
function sembrar<T extends object>(base: Fila, defecto: Fila): T {
  const id = (base.id as string | undefined) ?? (base._id as string | undefined) ?? nuevoIdDePrueba();
  for (const [k, v] of Object.entries(defecto)) if (!(k in base)) base[k] = v;
  base.id = id;
  base._id = id;
  return base as T;
}

/** Parámetros de nómina de pruebas: los de ley por defecto con la exoneración confirmada. */
export function parametrosEnMemoria(over: Partial<ParametrosNominaData> = {}) {
  const fila = sembrar<ParametrosNominaData>(
    { ...structuredClone(DEFAULT_PAYROLL_SETTINGS), exoneracionConfirmada: true, ...over },
    {},
  );
  return conCopias({
    fila,
    obtener: vi.fn(async () => fila),
    crear: vi.fn(async (datos: Fila) => asignar(fila, datos)),
    actualizar: vi.fn(async (_id: string, cambios: Fila) => asignar(fila, cambios)),
  });
}

export function corridasEnMemoria(iniciales: Partial<CorridaData>[] = []) {
  const filas: CorridaData[] = iniciales.map((c) =>
    sembrar<CorridaData>(c as Fila, { period: '2026-10', coverage: 'all', status: 'borrador', slips: [], sedeId: null }),
  );
  const buscar = (id: string) => filas.find((f) => f.id === id) ?? null;
  const conEmpleado = (f: CorridaData, ids: readonly string[]) => f.slips.some((s) => ids.includes(s.employeeId));
  return conCopias({
    filas,
    buscarPorId: vi.fn(async (id: string) => buscar(id)),
    buscarPorPeriodoCobertura: vi.fn(
      async (period: string, coverage: string, sedeId: string | null) =>
        filas.find((f) => f.period === period && f.coverage === coverage && (f.sedeId ?? null) === sedeId) ?? null,
    ),
    listarBorradores: vi.fn(async (periodos: readonly string[]) =>
      filas.filter((f) => f.status === 'borrador' && periodos.includes(f.period)),
    ),
    ultimaCerrada: vi.fn(async () =>
      [...filas].filter((f) => f.status === 'cerrada').sort((a, b) => b.period.localeCompare(a.period))[0] ?? null,
    ),
    listarResumen: vi.fn(async (sedeIds: readonly string[] | null) =>
      filas.filter((f) => !sedeIds || (f.coverage === 'sede' && !!f.sedeId && sedeIds.includes(f.sedeId))),
    ),
    periodoCerradoConEmpleado: vi.fn(async (periodos: readonly string[], employeeId: string) =>
      filas.find((f) => f.status === 'cerrada' && periodos.includes(f.period) && conEmpleado(f, [employeeId]))?.period ?? null,
    ),
    hayCerradaConEmpleados: vi.fn(async (period: string, ids: readonly string[]) =>
      filas.some((f) => f.period === period && f.status === 'cerrada' && conEmpleado(f, ids)),
    ),
    listarDelPeriodoConEmpleados: vi.fn(async (period: string, ids: readonly string[]) =>
      filas.filter((f) => f.period === period && conEmpleado(f, ids)),
    ),
    colillasDeEmpleado: vi.fn(
      async (filtro: { employeeId: string; periodos: readonly string[]; estados: readonly string[] }) =>
        filas
          .filter((f) => filtro.periodos.includes(f.period) && filtro.estados.includes(f.status))
          .map((f) => ({ period: f.period, slips: f.slips.filter((s) => s.employeeId === filtro.employeeId) }))
          .filter((c) => c.slips.length > 0),
    ),
    crear: vi.fn(async (nueva: Fila) => {
      const fila = sembrar<CorridaData>({ ...nueva }, {});
      filas.push(fila);
      return fila;
    }),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((f) => f.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
    reemplazarCalculo: vi.fn(async (id: string, calculo: { slips: ColillaData[]; totals: CorridaData['totals'] }) => {
      const f = buscar(id);
      return f ? asignar(f, calculo) : null;
    }),
    fijarPago: vi.fn(async (id: string, pago: CorridaData['pago']) => {
      const f = buscar(id);
      return f ? asignar(f, { pago }) : null;
    }),
    cerrar: vi.fn(async (id: string, cierre: { closedAt: Date; pago?: CorridaData['pago'] }) => {
      const f = buscar(id);
      return f ? asignar(f, { status: 'cerrada', closedAt: cierre.closedAt, pago: cierre.pago }) : null;
    }),
    reabrir: vi.fn(async (id: string) => {
      const f = buscar(id);
      if (!f) return null;
      f.status = 'borrador';
      delete f.closedAt;
      delete f.pago;
      return f;
    }),
  });
}

export function deduccionesEnMemoria(iniciales: Partial<DeduccionData>[] = []) {
  const filas: DeduccionData[] = iniciales.map((d) =>
    sembrar<DeduccionData>(d as Fila, { status: 'approved', source: 'manual', amount: 0 }),
  );
  const buscar = (id: string) => filas.find((f) => f.id === id) ?? null;
  return conCopias({
    filas,
    crear: vi.fn(async (nueva: Fila) => {
      const fila = sembrar<DeduccionData>({ ...nueva }, {});
      filas.push(fila);
      return fila;
    }),
    buscarPorId: vi.fn(async (id: string) => buscar(id)),
    listar: vi.fn(
      async (f: { sedeIds?: readonly string[] | null; employeeId?: string; status?: string }) =>
        filas.filter(
          (d) =>
            (!f.sedeIds || (!!d.sedeId && f.sedeIds.includes(d.sedeId))) &&
            (!f.employeeId || d.employeeId === f.employeeId) &&
            (!f.status || d.status === f.status),
        ),
    ),
    actualizar: vi.fn(async (id: string, cambios: Fila) => {
      const d = buscar(id);
      return d ? asignar(d, cambios) : null;
    }),
    listarAprobadasDe: vi.fn(async (ids: readonly string[]) =>
      filas.filter((d) => ids.includes(d.employeeId) && d.status === 'approved'),
    ),
    listarAplicadasDe: vi.fn(async (corridaId: string) =>
      filas.filter((d) => d.appliedRunId === corridaId && d.status === 'applied'),
    ),
    aplicarACorrida: vi.fn(async (ids: readonly string[], corridaId: string, period: string) => {
      const tomadas = filas.filter((d) => ids.includes(d.id) && d.status === 'approved');
      for (const d of tomadas) asignar(d, { status: 'applied', appliedRunId: corridaId, appliedPeriod: period });
      return tomadas.length;
    }),
    soltarDeCorrida: vi.fn(async (corridaId: string) => {
      for (const d of filas.filter((x) => x.appliedRunId === corridaId)) {
        d.status = 'approved';
        delete d.appliedRunId;
        delete d.appliedPeriod;
      }
    }),
    buscarAplicadaDeVenta: vi.fn(
      async (ventaId: string) => filas.find((d) => d.source === 'sale' && d.sourceId === ventaId && d.status === 'applied') ?? null,
    ),
    cancelarDeVenta: vi.fn(async (ventaId: string) => {
      for (const d of filas.filter((x) => x.source === 'sale' && x.sourceId === ventaId && ['pending', 'approved'].includes(x.status))) {
        d.status = 'cancelled';
      }
    }),
    restaurarDeVenta: vi.fn(async (ventaId: string) => {
      for (const d of filas.filter((x) => x.source === 'sale' && x.sourceId === ventaId && x.status === 'cancelled')) {
        d.status = 'pending';
      }
    }),
    crearArrastreSiNoExiste: vi.fn(async (n: Fila) => {
      if (filas.some((d) => d.source === 'arrastre' && d.sourceId === n.corridaId && d.employeeId === n.employeeId)) return false;
      const { corridaId, ...resto } = n;
      filas.push(sembrar<DeduccionData>({ ...resto, source: 'arrastre', sourceId: corridaId, status: 'approved' }, {}));
      return true;
    }),
    buscarArrastreAplicado: vi.fn(
      async (corridaId: string) => filas.find((d) => d.source === 'arrastre' && d.sourceId === corridaId && d.status === 'applied') ?? null,
    ),
    anularArrastres: vi.fn(async (corridaId: string) => {
      for (const d of filas.filter((x) => x.source === 'arrastre' && x.sourceId === corridaId && ['pending', 'approved'].includes(x.status))) {
        d.status = 'cancelled';
        d.sourceIdAnulado = d.sourceId;
        delete d.sourceId;
      }
    }),
  });
}

export function novedadesEnMemoria(iniciales: Partial<NovedadData>[] = []) {
  const filas: NovedadData[] = iniciales.map((n) => sembrar<NovedadData>(n as Fila, { estado: 'activa' }));
  const cruza = (n: NovedadData, employeeId: string, desde: string, hasta: string) =>
    n.employeeId === employeeId && n.estado === 'activa' && n.fechaInicio <= hasta && n.fechaFin >= desde;
  return conCopias({
    filas,
    crear: vi.fn(async (nueva: Fila) => {
      const fila = sembrar<NovedadData>({ ...nueva }, {});
      filas.push(fila);
      return fila;
    }),
    buscarPorId: vi.fn(async (id: string) => filas.find((f) => f.id === id) ?? null),
    listar: vi.fn(async (f: { employeeIds?: readonly string[]; fechaInicioHasta?: string; fechaFinDesde?: string }) =>
      filas.filter(
        (n) =>
          (!f.employeeIds || f.employeeIds.includes(n.employeeId)) &&
          (!f.fechaInicioHasta || n.fechaInicio <= f.fechaInicioHasta) &&
          (!f.fechaFinDesde || n.fechaFin >= f.fechaFinDesde),
      ),
    ),
    listarActivasQueTocan: vi.fn(async (ids: readonly string[], desde: string, hasta: string) =>
      filas.filter((n) => ids.includes(n.employeeId) && cruza(n, n.employeeId, desde, hasta)),
    ),
    listarVacaciones: vi.fn(async (employeeId: string, desde: string, hasta: string) =>
      filas.filter(
        (n) => n.employeeId === employeeId && n.estado === 'activa' && n.tipo === 'vacaciones' && n.fechaInicio >= desde && n.fechaInicio <= hasta,
      ),
    ),
    buscarCruce: vi.fn(async (employeeId: string, desde: string, hasta: string) =>
      filas.find((n) => cruza(n, employeeId, desde, hasta)) ?? null,
    ),
    listarCruzadasSalvo: vi.fn(async (id: string, employeeId: string, desde: string, hasta: string) =>
      filas.filter((n) => n.id !== id && cruza(n, employeeId, desde, hasta)),
    ),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((f) => f.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
    anular: vi.fn(async (id: string, por: string | undefined) => {
      const n = filas.find((f) => f.id === id && f.estado === 'activa');
      return n ? asignar(n, { estado: 'anulada', anuladaPor: por, anuladaEn: new Date() }) : null;
    }),
  });
}

export function liquidacionesEnMemoria(iniciales: Partial<LiquidacionData>[] = []) {
  const filas: LiquidacionData[] = iniciales.map((l) => sembrar<LiquidacionData>(l as Fila, { estado: 'borrador' }));
  return conCopias({
    filas,
    crear: vi.fn(async (nueva: Fila) => {
      const fila = sembrar<LiquidacionData>({ ...nueva }, {});
      filas.push(fila);
      return fila;
    }),
    buscarPorId: vi.fn(async (id: string) => filas.find((f) => f.id === id) ?? null),
    listar: vi.fn(async (f: { employeeIds?: readonly string[] }) =>
      filas.filter((l) => !f.employeeIds || f.employeeIds.includes(l.employeeId)),
    ),
    buscarAprobadaDe: vi.fn(async (employeeId: string) =>
      filas.find((l) => l.employeeId === employeeId && l.estado === 'aprobada') ?? null,
    ),
    listarVigentesDelRetiro: vi.fn(async (desde: string, hasta: string) =>
      filas.filter((l) => l.fechaRetiro >= desde && l.fechaRetiro <= hasta && ['borrador', 'aprobada'].includes(l.estado)),
    ),
    aprobar: vi.fn(async (id: string, pago: { medio: string; fecha: string }, por: string | undefined) => {
      const l = filas.find((f) => f.id === id && f.estado === 'borrador');
      return l ? asignar(l, { estado: 'aprobada', pago, aprobadaPor: por, aprobadaEn: new Date() }) : null;
    }),
    anular: vi.fn(async (id: string, por: string | undefined) => {
      const l = filas.find((f) => f.id === id && f.estado !== 'anulada');
      return l ? asignar(l, { estado: 'anulada', anuladaPor: por, anuladaEn: new Date() }) : null;
    }),
  });
}

export function quincenasEnMemoria(iniciales: Partial<QuincenaData>[] = []) {
  const filas: QuincenaData[] = iniciales.map((q) =>
    sembrar<QuincenaData>(q as Fila, { estado: 'pagada', coverage: 'all', lineas: [], total: 0 }),
  );
  const buscar = (id: string) => filas.find((f) => f.id === id) ?? null;
  return conCopias({
    filas,
    crear: vi.fn(async (nueva: Fila) => {
      const fila = sembrar<QuincenaData>({ ...nueva }, {});
      filas.push(fila);
      return fila;
    }),
    buscarPorId: vi.fn(async (id: string) => buscar(id)),
    listarPagadasConEmpleados: vi.fn(async (period: string, ids: readonly string[]) =>
      filas.filter((q) => q.period === period && q.estado === 'pagada' && q.lineas.some((l) => ids.includes(l.employeeId))),
    ),
    listarPagadasDelPeriodo: vi.fn(async (period: string) => filas.filter((q) => q.period === period && q.estado === 'pagada')),
    listar: vi.fn(async (f: { period?: string; sedeIds?: readonly string[] | null }) =>
      filas.filter(
        (q) =>
          (!f.period || q.period === f.period) &&
          (!f.sedeIds || (q.coverage === 'sede' && !!q.sedeId && f.sedeIds.includes(q.sedeId))),
      ),
    ),
    eliminar: vi.fn(async (id: string) => {
      const i = filas.findIndex((f) => f.id === id);
      if (i >= 0) filas.splice(i, 1);
    }),
    anular: vi.fn(async (id: string, a: Fila) => {
      const q = buscar(id);
      if (!q) return null;
      q.estado = 'anulada';
      q.anuladaPor = a.anuladaPor;
      q.anuladaEn = a.anuladaEn;
      q.motivoAnulacion = a.motivoAnulacion;
      return q;
    }),
    restaurar: vi.fn(async (id: string) => {
      const q = buscar(id);
      if (!q) return null;
      q.estado = 'pagada';
      delete q.anuladaPor;
      delete q.anuladaEn;
      delete q.motivoAnulacion;
      return q;
    }),
  });
}

export function pagosPrestacionEnMemoria(iniciales: Partial<PagoPrestacionData>[] = []) {
  const filas: PagoPrestacionData[] = iniciales.map((p) => sembrar<PagoPrestacionData>(p as Fila, { estado: 'registrado' }));
  const buscar = (id: string) => filas.find((f) => f.id === id) ?? null;
  return conCopias({
    filas,
    crear: vi.fn(async (nuevo: Fila) => {
      const fila = sembrar<PagoPrestacionData>({ ...nuevo }, {});
      filas.push(fila);
      return fila;
    }),
    buscarPorId: vi.fn(async (id: string) => buscar(id)),
    buscarVivo: vi.fn(
      async (employeeId: string, tipo: string, desde: string, hasta: string) =>
        filas.find(
          (p) => p.estado === 'registrado' && p.employeeId === employeeId && p.tipo === tipo && p.periodoDesde === desde && p.periodoHasta === hasta,
        ) ?? null,
    ),
    buscarCruzado: vi.fn(
      async (employeeId: string, tipo: string, desde: string, hasta: string) =>
        filas.find(
          (p) => p.estado === 'registrado' && p.employeeId === employeeId && p.tipo === tipo && p.periodoDesde <= hasta && p.periodoHasta >= desde,
        ) ?? null,
    ),
    listar: vi.fn(async (f: { employeeIds?: readonly string[]; anio?: string; incluirAnulados?: boolean }) =>
      filas.filter(
        (p) =>
          (!f.employeeIds || f.employeeIds.includes(p.employeeId)) &&
          (!f.anio || p.pago.fecha.startsWith(f.anio)) &&
          (f.incluirAnulados || p.estado === 'registrado'),
      ),
    ),
    anular: vi.fn(async (id: string, a: Fila) => {
      const p = filas.find((f) => f.id === id && f.estado === 'registrado');
      return p ? asignar(p, { estado: 'anulado', ...a }) : null;
    }),
  });
}
