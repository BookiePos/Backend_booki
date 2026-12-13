import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PendienteConciliacion } from '../domain/asiento';
import type {
  FalloDelLibro,
  OperacionConciliacion,
} from '../domain/conciliacion';
import {
  PENDIENTE_CONCILIACION_REPOSITORY,
  type PendienteConciliacionRepository,
} from '../domain/repositories/pendiente-conciliacion.repository';

/**
 * Pendientes de conciliación del libro (checklist 1.13): los asientos que el
 * posteo automático no pudo escribir o reversar. Antes solo quedaba una línea
 * en el log; ahora queda una fila por empresa que la API expone y que el
 * script de reconstrucción resuelve.
 */
@Injectable()
export class LedgerConciliacionService {
  private readonly logger = new Logger('LedgerConciliacion');

  constructor(
    @Inject(PENDIENTE_CONCILIACION_REPOSITORY)
    private readonly pendientes: PendienteConciliacionRepository,
  ) {}

  /**
   * Anota el fallo. Nunca lanza: se llama desde el `catch` de un posteo
   * best-effort y no debe tumbar la operación de negocio que lo originó. Un
   * fallo repetido del mismo origen y operación suma intentos en la misma fila.
   */
  async registrar(fallo: FalloDelLibro): Promise<void> {
    try {
      await this.pendientes.anotarFallo(fallo, new Date());
    } catch (err) {
      this.logger.error(
        `CONCILIAR: tampoco se pudo anotar el pendiente ${fallo.operacion} ${fallo.sourceType} ${fallo.sourceId}: ${(err as Error).message}`,
      );
    }
  }

  async contarAbiertos(): Promise<number> {
    return this.pendientes.contarAbiertos();
  }

  async listarAbiertos(limit = 100): Promise<PendienteConciliacion[]> {
    return this.pendientes.listarAbiertos(Math.min(Math.max(limit, 1), 500));
  }

  /**
   * Todos los pendientes abiertos, en páginas por `_id` (lo usa el script de
   * reconstrucción, que no puede quedarse con los primeros N).
   */
  async todosLosAbiertos(pagina = 500): Promise<PendienteConciliacion[]> {
    const todos: PendienteConciliacion[] = [];
    for (;;) {
      const ultimo = todos[todos.length - 1]?.id ?? null;
      const lote = await this.pendientes.paginaDeAbiertos(ultimo, pagina);
      todos.push(...lote);
      if (lote.length < pagina) return todos;
    }
  }

  /** Cierra el pendiente abierto de ese origen y operación (si lo hay). */
  async resolver(
    sourceType: string,
    sourceId: string,
    operacion: OperacionConciliacion,
  ): Promise<void> {
    await this.pendientes.resolver(sourceType, sourceId, operacion, new Date());
  }
}
