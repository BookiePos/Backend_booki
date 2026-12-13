export const CONTADOR_REPOSITORY = Symbol('ContadorRepository');

/**
 * Contadores atómicos de la empresa activa: consecutivos (ventas `FV-`, cuentas
 * `-C-`, bloques offline `FVC-`) y candados de idempotencia que se guardan con
 * la misma forma (`idem:<llave>`, con la hora en `seq`). Cada operación es una
 * sola instrucción atómica en la base: nadie lee, calcula y escribe.
 */
export interface ContadorRepository {
  /**
   * Suma `incremento` al contador `clave` (lo crea en 0 si no existe) y
   * devuelve el valor resultante. Dos llamadas a la vez reciben valores
   * distintos y sin huecos.
   */
  siguiente(clave: string, incremento?: number): Promise<number>;

  /** Crea el contador con `valor`; `false` si ya existía (otro lo tomó). */
  crearSiNoExiste(clave: string, valor: number): Promise<boolean>;

  /**
   * Pone `valor` solo si el actual es menor que `limite`: toma un candado cuyo
   * dueño murió. `true` si lo tomó.
   */
  retomarSiMenorQue(clave: string, limite: number, valor: number): Promise<boolean>;

  eliminar(clave: string): Promise<void>;
}
