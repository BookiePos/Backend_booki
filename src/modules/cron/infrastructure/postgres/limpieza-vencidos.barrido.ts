import { Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, lt } from 'drizzle-orm';
import { motorDatos } from '../../../../shared/db/motor';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { recorrerEmpresas } from '../../../../shared/barridos/recorrer-empresas';
import type { ResultadoBarrido } from '../../../../shared/barridos/resultado-barrido';
import { refreshTokens } from '../../../core-auth/infrastructure/postgres/core-auth.schema';
import {
  businesses,
  loginFallos,
  passwordResets,
  registrosPendientes,
} from '../../../control/infrastructure/postgres/control.schema';

const PRESUPUESTO_MS = 60_000;
const DIA_MS = 86_400_000;

/**
 * Borra lo vencido que Mongo quitaba solo con índices TTL (Postgres no tiene):
 * `password_resets` (un día después de vencer, como el TTL), `registros_pendientes`,
 * `login_fallos` y `refresh_tokens`. Nada depende de que corra a tiempo: las
 * lecturas ya comparan la fecha de vencimiento con el reloj.
 *
 * Tenencia: no usa un rol que salte RLS. Las tablas de control van por `control()`
 * y `refresh_tokens` empresa por empresa con `withTenant`. Recorre TODAS las
 * empresas, también las suspendidas: el TTL de Mongo no las distinguía.
 */
@Injectable()
export class LimpiezaVencidosBarrido {
  private readonly logger = new Logger(LimpiezaVencidosBarrido.name);

  constructor(private readonly pg: PostgresService) {}

  /** Con el motor Mongo no hace falta: los índices TTL siguen ahí. */
  aplica(): boolean {
    return motorDatos() === 'postgres';
  }

  /** Nunca lanza: el fallo se devuelve para que `/cron/diario` lo vea. */
  async barrer(opts: { hasta?: number; ahora?: Date } = {}): Promise<ResultadoBarrido> {
    const ahora = opts.ahora ?? new Date();
    try {
      const control = await this.pg.control(async (tx) => ({
        resets: (
          await tx
            .delete(passwordResets)
            .where(lt(passwordResets.expiresAt, new Date(ahora.getTime() - DIA_MS)))
            .returning({ id: passwordResets.id })
        ).length,
        registros: (
          await tx
            .delete(registrosPendientes)
            .where(lt(registrosPendientes.expiresAt, ahora))
            .returning({ id: registrosPendientes.id })
        ).length,
        fallosLogin: (
          await tx.delete(loginFallos).where(lt(loginFallos.hasta, ahora)).returning({ id: loginFallos.id })
        ).length,
      }));
      const empresas = await this.pg.control((tx) =>
        tx.select({ id: businesses.id }).from(businesses).orderBy(asc(businesses.id)),
      );
      let tokens = 0;
      const { procesadas, pendientes, fallidas } = await recorrerEmpresas(
        empresas,
        async ({ id }) => {
          const borrados = await this.pg.withTenant(id, (tx) =>
            tx
              .delete(refreshTokens)
              .where(and(eq(refreshTokens.businessId, id), lt(refreshTokens.expiresAt, ahora)))
              .returning({ id: refreshTokens.id }),
          );
          tokens += borrados.length;
        },
        {
          hasta: opts.hasta ?? Date.now() + PRESUPUESTO_MS,
          clave: (e) => e.id,
          // Cada día empieza por otra empresa: si falta tiempo, no se queda siempre la misma.
          desplazamiento: Math.floor(ahora.getTime() / DIA_MS),
        },
      );
      const cifras = { ...control, tokens, empresas: empresas.length, procesadas, pendientes, fallidas: fallidas.length };
      if (fallidas.length > 0) {
        return { estado: 'error', detalle: `falló en ${fallidas.length} empresa(s)`, cifras };
      }
      // Lo pendiente no es un error: se borra mañana y nadie lo lee mientras tanto.
      return { estado: 'ok', cifras };
    } catch (err) {
      const detalle = err instanceof Error ? err.message : String(err);
      this.logger.error(`Fallo en la limpieza de vencidos: ${detalle}`);
      return { estado: 'error', detalle };
    }
  }
}
