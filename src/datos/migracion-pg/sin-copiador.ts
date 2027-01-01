import type { BaseMongo, Copiador, Documento, FuenteMongo, SinCopiador } from './tipos';

/** Colecciones que no se copian a propósito, con el motivo. */
export const COLECCIONES_IGNORADAS: Record<string, string> = {
  throttle_ventanas: 'ventanas del límite de peticiones: caducan solas en minutos',
};

/**
 * Lo que hay en la base de Mongo y ningún copiador lee: colecciones sin copiador y, en
 * las que se reparten por filtro (`counters`), los documentos fuera de todos los filtros.
 * Evita que algo se quede atrás en silencio.
 */
export async function buscarSinCopiador(fuente: FuenteMongo, base: BaseMongo, registro: Copiador[]): Promise<SinCopiador[]> {
  const delAlcance = registro.filter((c) => c.alcance === base.tipo);
  const salida: SinCopiador[] = [];
  for (const coleccion of await fuente.colecciones(base)) {
    if (coleccion in COLECCIONES_IGNORADAS) continue;
    const suyos = delAlcance.filter((c) => c.coleccion === coleccion);
    if (suyos.some((c) => !c.filtro)) continue;
    const filtros = suyos.map((c) => c.filtro) as Documento[];
    const documentos = await fuente.contar(base, coleccion, filtros.length > 0 ? { $nor: filtros } : {});
    if (documentos > 0) salida.push({ coleccion, documentos });
  }
  return salida;
}
