import type { PgTable } from 'drizzle-orm/pg-core';
import { filaDirecta, type OpcionesFila } from './mapeo';
import type { Alcance, Copiador, Documento, ResultadoMapeo } from './tipos';

export interface OpcionesDirecto {
  nombre: string;
  alcance: Alcance;
  coleccion: string;
  tabla: PgTable;
  filtro?: Documento;
  sumas?: string[];
  renombres?: OpcionesFila['renombres'];
  /** Ajusta el documento ANTES de mapear (aplanar subdocumentos, defaults del repositorio). */
  preparar?: (doc: Documento) => Documento;
  alConflicto?: Copiador['alConflicto'];
  despues?: Copiador['despues'];
  verificaciones?: Copiador['verificaciones'];
}

/**
 * Copiador de una colección que va a UNA tabla con los mismos nombres de campo
 * (el caso normal). Para hijas o campos que se reparten en varias columnas,
 * escribe el `mapear` a mano (ver `copiadores/libro.ts`).
 */
export function directo(o: OpcionesDirecto): Copiador {
  return {
    nombre: o.nombre,
    alcance: o.alcance,
    coleccion: o.coleccion,
    filtro: o.filtro,
    tabla: o.tabla,
    sumas: o.sumas,
    alConflicto: o.alConflicto,
    despues: o.despues,
    verificaciones: o.verificaciones,
    mapear(doc, ctx): ResultadoMapeo {
      const d = o.preparar ? o.preparar(doc) : doc;
      const { fila, problemas } = filaDirecta(o.tabla, d, ctx, { renombres: o.renombres });
      return { filas: [{ tabla: o.tabla, fila }], problemas };
    },
  };
}
