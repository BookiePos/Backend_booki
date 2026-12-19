export const FOLIO_REPOSITORY = Symbol('FolioRepository');

/**
 * Consecutivos de la facturación y la nómina electrónica (`fe:...`, `nc:...`,
 * nómina por NIT y prefijo). Cada operación es UNA instrucción atómica en la
 * base: el número del rango autorizado por la DIAN es un recurso escaso y
 * nunca se lee, calcula y escribe por separado.
 */
export interface FolioRepository {
  /** Suma 1 al contador (lo crea en 0 si no existe) y devuelve el valor nuevo. */
  siguiente(clave: string): Promise<number>;

  /** Devuelve el folio tomado, solo si el contador sigue en `seq` (nadie tomó otro después). */
  devolver(clave: string, seq: number): Promise<void>;

  /** Sube el contador a `seq` si va por detrás (nunca lo baja); lo crea si no existe. */
  subirA(clave: string, seq: number): Promise<void>;

  /** Fija el contador en `seq` (lo crea si no existe). */
  fijar(clave: string, seq: number): Promise<void>;

  /** Valor actual sin consumirlo; 0 si no existe. */
  leer(clave: string): Promise<number>;
}
