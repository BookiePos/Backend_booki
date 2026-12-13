import { Inject, Injectable, Logger } from '@nestjs/common';
import type { RegistroAuditoria } from '../domain/audit-log';
import {
  REGISTRO_AUDITORIA_REPOSITORY,
  type RegistroAuditoriaRepository,
} from '../domain/repositories/registro-auditoria.repository';

export interface AuditRecord {
  userId?: string;
  userEmail?: string;
  userName?: string;
  role?: string;
  method: string;
  path: string;
  statusCode?: number;
  success: boolean;
  ip?: string;
  durationMs?: number;
  error?: string;
  /** Evento de negocio explícito; ver `AuditLog.action`. */
  action?: string;
  /** Datos del evento. Nunca secretos ni contraseñas. */
  detail?: Record<string, string>;
}

export interface AuditQuery {
  userEmail?: string;
  module?: string;
  from?: string;
  to?: string;
  method?: string;
  limit?: number;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  constructor(
    @Inject(REGISTRO_AUDITORIA_REPOSITORY)
    private readonly logs: RegistroAuditoriaRepository,
  ) {}

  /** Primer segmento de la ruta ('/finance/expenses' → 'finance'). */
  private moduleOf(path: string): string {
    const seg = path.replace(/^\/+/, '').split(/[/?]/)[0];
    return seg || '/';
  }

  /**
   * Registra un evento. Nunca lanza: la auditoría no debe tumbar la operación
   * de negocio si la escritura del log falla.
   */
  async record(rec: AuditRecord): Promise<void> {
    try {
      await this.logs.registrar({
        ...rec,
        module: this.moduleOf(rec.path),
      });
    } catch (err) {
      this.logger.warn(
        `No se pudo registrar auditoría: ${(err as Error).message}`,
      );
    }
  }

  async list(query: AuditQuery): Promise<RegistroAuditoria[]> {
    return this.logs.listar({
      userEmail: query.userEmail || undefined,
      module: query.module || undefined,
      method: query.method ? query.method.toUpperCase() : undefined,
      desde: query.from ? new Date(`${query.from}T00:00:00`) : undefined,
      hasta: query.to ? new Date(`${query.to}T23:59:59.999`) : undefined,
      limit: Math.min(Math.max(query.limit ?? 200, 1), 1000),
    });
  }

  /** Módulos distintos vistos (para poblar el filtro de la UI). */
  async modules(): Promise<string[]> {
    return this.logs.modulos();
  }
}
