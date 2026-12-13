import type { RegistroPendienteRecord } from '../business';

export const REGISTRO_PENDIENTE_REPOSITORY = Symbol(
  'RegistroPendienteRepository',
);

/** Datos que reemplazan al enlace de confirmación vivo de un correo. */
export interface ConfirmacionPendiente {
  tokenHash: string;
  datos: Record<string, unknown>;
  passwordHash: string;
  expiresAt: Date;
  ultimoEnvioAt: Date;
  envios: number;
  envioDiaInicio: Date;
}

/** Contadores del aviso «ya tienes cuenta». */
export interface AvisoPendiente {
  ultimoEnvioAt: Date;
  envios: number;
  envioDiaInicio: Date;
  expiresAt: Date;
}

/**
 * Altas que esperan la confirmación del correo (base de control). A lo sumo un
 * enlace de confirmación vivo por correo: el repositorio lo garantiza con una
 * restricción única, y `reemplazarConfirmacion` devuelve `false` cuando otra
 * solicitud ganó la carrera.
 */
export interface RegistroPendienteRepository {
  /** Todos los pendientes (confirmación y aviso) de un correo. */
  findByEmail(email: string): Promise<RegistroPendienteRecord[]>;
  /** Confirmación vigente de un correo (para reenviar). */
  findConfirmacionVigente(
    email: string,
    ahora: Date,
  ): Promise<RegistroPendienteRecord | null>;
  /** Confirmación vigente por hash del token (para validar la contraseña). */
  findConfirmacionPorToken(
    tokenHash: string,
    ahora: Date,
  ): Promise<RegistroPendienteRecord | null>;
  /** Crea o actualiza el aviso del correo (upsert). */
  upsertAviso(email: string, aviso: AvisoPendiente): Promise<void>;
  /**
   * Crea o reemplaza la confirmación del correo, limpia `consumiendoAt` y pone
   * `intentosFallidos` a 0. `false` si otra solicitud ganó la carrera.
   */
  reemplazarConfirmacion(
    email: string,
    datos: ConfirmacionPendiente,
  ): Promise<boolean>;
  /**
   * Cambia el token solo si sigue siendo `tokenHashActual` (dos reenvíos a la
   * vez no dejan dos enlaces vivos). `false` si perdió.
   */
  rotarToken(
    id: string,
    tokenHashActual: string,
    cambios: {
      tokenHash: string;
      ultimoEnvioAt: Date;
      envios: number;
      envioDiaInicio: Date;
    },
  ): Promise<boolean>;
  /** Suma un intento fallido y devuelve el total; `null` si ya no existe. */
  registrarIntentoFallido(
    id: string,
    tokenHash: string,
  ): Promise<number | null>;
  /** Borra el pendiente si sigue teniendo ese token. */
  eliminar(id: string, tokenHash: string): Promise<void>;
  /**
   * Reclama la confirmación para crear la empresa: marca `consumiendoAt` solo
   * si nadie la tiene o la marca ya venció (`venceAntesDe`). Atómico.
   */
  reclamar(
    tokenHash: string,
    ahora: Date,
    venceAntesDe: Date,
  ): Promise<RegistroPendienteRecord | null>;
  /** Suelta la marca `consumiendoAt` para poder reintentar. */
  soltar(id: string): Promise<void>;
}
