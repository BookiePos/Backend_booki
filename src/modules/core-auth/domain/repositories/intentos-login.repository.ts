export const INTENTOS_LOGIN_REPOSITORY = Symbol('IntentosLoginRepository');

/** Ventana de fallos de login de un identificador. */
export interface VentanaFallos {
  hits: number;
  hasta: Date;
}

/**
 * Contador de fallos de login por identificador (correo o usuario), en la
 * base de control. La llave ya viene normalizada por el servicio.
 */
export interface IntentosLoginRepository {
  /** La ventana de la llave si sigue vigente (su `hasta` es futuro). */
  ventanaVigente(llave: string): Promise<VentanaFallos | null>;
  /** Suma un fallo; abre una ventana de `ventanaMs` si no había una vigente. */
  contarFallo(llave: string, ventanaMs: number): Promise<void>;
  borrar(llave: string): Promise<void>;
}
