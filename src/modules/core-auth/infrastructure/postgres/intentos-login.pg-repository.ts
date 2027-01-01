import { Injectable } from "@nestjs/common";
import { and, eq, gt, sql } from "drizzle-orm";
import { PostgresService } from "../../../../shared/db/postgres.module";
import { loginFallos } from "../../../control/infrastructure/postgres/control.schema";
import type {
  IntentosLoginRepository,
  VentanaFallos,
} from "../../domain/repositories/intentos-login.repository";

/**
 * Fallos de login en `login_fallos` (plano de control). Reemplaza el contador en
 * ventana de Mongo (`shared/throttle/contador-ventana`, dos pasos + índice TTL)
 * por UN `insert … on conflict do update` atómico: el bloqueo de fila que toma
 * Postgres en el conflicto serializa a dos instancias que abren la misma ventana.
 *
 * Sin TTL: las filas vencidas las borra `/cron/diario` (`LimpiezaVencidosBarrido`);
 * mientras tanto no estorban, porque lectura y escritura comparan `hasta`.
 */
@Injectable()
export class IntentosLoginPgRepository implements IntentosLoginRepository {
  constructor(private readonly pg: PostgresService) {}

  async ventanaVigente(llave: string): Promise<VentanaFallos | null> {
    const [f] = await this.pg.control((tx) =>
      tx
        .select()
        .from(loginFallos)
        .where(
          and(eq(loginFallos.id, llave), gt(loginFallos.hasta, new Date())),
        )
        .limit(1),
    );
    return f ? { hits: f.hits, hasta: f.hasta } : null;
  }

  async contarFallo(llave: string, ventanaMs: number): Promise<void> {
    const ahora = new Date();
    const hasta = new Date(ahora.getTime() + ventanaMs);
    const ahoraIso = ahora.toISOString();
    const hastaIso = hasta.toISOString();
    await this.pg.control((tx) =>
      tx
        .insert(loginFallos)
        .values({ id: llave, hits: 1, hasta })
        .onConflictDoUpdate({
          target: loginFallos.id,
          set: {
            // Ventana vigente: suma uno y conserva `hasta`. Vencida: abre otra con 1.
            hits: sql`case when ${loginFallos.hasta} > ${ahoraIso}::timestamptz then ${loginFallos.hits} + 1 else 1 end`,
            hasta: sql`case when ${loginFallos.hasta} > ${ahoraIso}::timestamptz then ${loginFallos.hasta} else ${hastaIso}::timestamptz end`,
          },
        }),
    );
  }

  async borrar(llave: string): Promise<void> {
    await this.pg.control((tx) =>
      tx.delete(loginFallos).where(eq(loginFallos.id, llave)),
    );
  }
}
