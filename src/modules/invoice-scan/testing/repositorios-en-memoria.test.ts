import { vi } from 'vitest';
import type {
  AliasProveedorData,
  CambiosFactura,
  FacturaEscaneadaData,
  HistorialData,
  NuevaFacturaEscaneada,
} from '../domain/factura-escaneada';
import type { FacturaEscaneadaRepository } from '../domain/repositories/factura-escaneada.repository';
import type { AliasProveedorRepository } from '../domain/repositories/alias-proveedor.repository';

let secuencia = 0;
/** Id de 24 hex, único y estable por prueba. */
export const idDePrueba = (): string => (++secuencia).toString(16).padStart(24, '0');

/**
 * Facturas escaneadas en memoria. Con `copias: false` (por defecto) devuelve
 * LA MISMA referencia que se sembró: lo que el servicio le cambia al objeto es
 * lo que la prueba ve, y `actualizar` solo queda registrado. Con `copias: true`
 * se porta como una base: entrega copias y `actualizar` escribe de verdad,
 * campo por campo, así que prueba qué se persiste.
 *
 * Las reglas de alcance por sede son las del repositorio de Mongo.
 */
export function facturasEnMemoria(
  semilla: FacturaEscaneadaData[] = [],
  opciones: { copias?: boolean } = {},
) {
  const copias = opciones.copias ?? false;
  const filas = new Map<string, FacturaEscaneadaData>(semilla.map((s) => [s.id, s]));
  const salida = <T extends FacturaEscaneadaData | null>(f: T): T =>
    (copias && f ? structuredClone(f) : f) as T;
  const visibleSinSede = (s: FacturaEscaneadaData, sedeIds: readonly string[]) =>
    !s.sedeId && (!s.uploaderSedeIds || s.uploaderSedeIds.some((i) => sedeIds.includes(i)));

  const repo = {
    filas,
    crear: vi.fn(async (datos: NuevaFacturaEscaneada) => {
      const id = idDePrueba();
      const fila = {
        extractions: undefined,
        supplierMatch: 'unknown',
        lineDecisions: [],
        appliedTo: { expenseIds: [], createdProductIds: [] },
        ...datos,
        id,
        _id: id,
        createdAt: new Date(),
      } as FacturaEscaneadaData;
      filas.set(id, fila);
      return salida(fila);
    }),
    buscarPorId: vi.fn(async (id: string) => salida(filas.get(id) ?? null)),
    listar: vi.fn(async (filtro: { status?: string; sedeIds: readonly string[] | null }) =>
      [...filas.values()]
        .filter((s) => !filtro.status || s.status === filtro.status)
        .filter(
          (s) =>
            !filtro.sedeIds ||
            (s.sedeId ? filtro.sedeIds.includes(s.sedeId) : visibleSinSede(s, filtro.sedeIds)),
        )
        .reverse()
        .slice(0, 200)
        .map(salida),
    ),
    buscarHermana: vi.fn(
      async (
        de: Pick<FacturaEscaneadaData, 'id' | 'supplierDocNumber' | 'invoiceNumber' | 'sedeId'>,
        sedeIds: readonly string[] | null,
      ) =>
        salida(
          [...filas.values()].find(
            (s) =>
              s.id !== de.id &&
              s.supplierDocNumber === de.supplierDocNumber &&
              s.invoiceNumber === de.invoiceNumber &&
              ['uploaded', 'extracted', 'failed'].includes(s.status) &&
              (!sedeIds || (de.sedeId && s.sedeId === de.sedeId) || visibleSinSede(s, sedeIds)),
          ) ?? null,
        ),
    ),
    actualizar: vi.fn(
      async (id: string, cambios: CambiosFactura, historial: readonly HistorialData[] = []) => {
        const fila = filas.get(id);
        if (!fila || !copias) return;
        Object.assign(fila, cambios);
        fila.history.push(...historial);
      },
    ),
    sumarLecturas: vi.fn(async (id: string, delta: number) => {
      const fila = filas.get(id);
      if (!fila) return undefined;
      fila.extractions = (fila.extractions ?? 0) + delta;
      return fila.extractions;
    }),
    fijarLecturas: vi.fn(async (id: string, lecturas: number) => {
      const fila = filas.get(id);
      if (fila) fila.extractions = lecturas;
    }),
    eliminar: vi.fn(async (id: string) => {
      filas.delete(id);
    }),
  };
  return repo satisfies FacturaEscaneadaRepository & { filas: Map<string, FacturaEscaneadaData> };
}

/** Nombres de proveedor en memoria. */
export function aliasesEnMemoria(semilla: AliasProveedorData[] = []) {
  const filas = new Map<string, AliasProveedorData>(semilla.map((a) => [a.id, a]));
  const repo = {
    filas,
    registrar: vi.fn(async () => undefined),
    listar: vi.fn(async (f: { productId?: string; supplierId?: string }) =>
      [...filas.values()].filter(
        (a) =>
          (!f.productId || a.productId === f.productId) && (!f.supplierId || a.supplierId === f.supplierId),
      ),
    ),
    listarDeProveedor: vi.fn(async (supplierId: string) =>
      [...filas.values()].filter((a) => a.supplierId === supplierId),
    ),
    buscarPorProveedorYTexto: vi.fn(
      async (supplierId: string, rawText: string) =>
        [...filas.values()].find((a) => a.supplierId === supplierId && a.rawText === rawText) ?? null,
    ),
    crear: vi.fn(async (d: { supplierId: string; rawText: string; textoOriginal: string; productId: string; contenido?: number }) => {
      const id = idDePrueba();
      const fila: AliasProveedorData = { ...d, id, _id: id, hits: 0 };
      filas.set(id, fila);
      return fila;
    }),
    actualizar: vi.fn(async (id: string, c: { productId?: string; contenido?: number | null }) => {
      const fila = filas.get(id);
      if (!fila) return false;
      if (c.productId) fila.productId = c.productId;
      if (c.contenido !== undefined) fila.contenido = c.contenido ?? undefined;
      return true;
    }),
    eliminar: vi.fn(async (id: string) => filas.delete(id)),
  };
  return repo satisfies AliasProveedorRepository & { filas: Map<string, AliasProveedorData> };
}
