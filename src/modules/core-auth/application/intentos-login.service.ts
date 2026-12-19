import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  INTENTOS_LOGIN_REPOSITORY,
  type IntentosLoginRepository,
  type VentanaFallos,
} from '../domain/repositories/intentos-login.repository';
import { sinLimitesParaE2e } from '../../../shared/throttle/sin-limites-e2e';

/** Fallos seguidos que bloquean la cuenta. */
export const FALLOS_PARA_BLOQUEO = 5;
/** Ventana en la que se cuentan, y que dura el bloqueo. */
export const VENTANA_FALLOS_MS = 15 * 60_000;

/**
 * Bloqueo temporal por cuenta tras varios fallos de login (ítem 4.3).
 *
 * El throttle por IP no frena a quien prueba contraseñas desde muchas IP
 * contra la misma cuenta. Aquí se cuenta por identificador (correo o usuario),
 * exista o no: si solo se contaran las cuentas que existen, el bloqueo diría
 * cuáles existen. Cinco fallos en 15 minutos bloquean hasta que la ventana
 * termina; un login correcto la borra.
 *
 * El precio conocido: cualquiera puede bloquear una cuenta ajena 15 minutos
 * fallando a propósito. Por eso el bloqueo es corto y la recuperación de
 * contraseña sigue abierta.
 *
 * Fallar al contar no impide entrar: el login ya está detrás del throttle por
 * IP, y dejar a todos fuera por un fallo de la base sería peor.
 */
@Injectable()
export class IntentosLoginService {
  private readonly logger = new Logger('IntentosLogin');
  constructor(
    @Inject(INTENTOS_LOGIN_REPOSITORY)
    private readonly intentos: IntentosLoginRepository,
  ) {}

  /** 429 si la cuenta está bloqueada. */
  async assertNoBloqueada(identificador: string): Promise<void> {
    if (sinLimitesParaE2e()) return;
    let doc: VentanaFallos | null = null;
    try {
      doc = await this.intentos.ventanaVigente(llave(identificador));
    } catch (err) {
      this.logger.warn(`No se pudo leer el bloqueo: ${(err as Error).message}`);
      return;
    }
    if (doc && doc.hits >= FALLOS_PARA_BLOQUEO) {
      const minutos = Math.max(1, Math.ceil((doc.hasta.getTime() - Date.now()) / 60_000));
      throw new HttpException(
        `Demasiados intentos fallidos. Espera ${minutos} min o recupera tu contraseña.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async registrarFallo(identificador: string): Promise<void> {
    if (sinLimitesParaE2e()) return;
    try {
      await this.intentos.contarFallo(llave(identificador), VENTANA_FALLOS_MS);
    } catch (err) {
      this.logger.warn(`No se pudo contar el fallo: ${(err as Error).message}`);
    }
  }

  async limpiar(identificador: string): Promise<void> {
    try {
      await this.intentos.borrar(llave(identificador));
    } catch (err) {
      this.logger.warn(`No se pudo limpiar el contador: ${(err as Error).message}`);
    }
  }
}

const llave = (identificador: string): string =>
  `login:${identificador.trim().toLowerCase()}`;
