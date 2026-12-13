import type { FiltroAuditoria, NuevoRegistroAuditoria, RegistroAuditoria } from '../audit-log';

export const REGISTRO_AUDITORIA_REPOSITORY = Symbol('RegistroAuditoriaRepository');

/**
 * Registro de auditoría de la empresa activa. De SOLO AGREGAR: a propósito no
 * hay actualizar ni borrar, y no se deben añadir.
 */
export interface RegistroAuditoriaRepository {
  /** Agrega un registro. */
  registrar(registro: NuevoRegistroAuditoria): Promise<void>;

  /** Los registros que cumplen el filtro, del más reciente al más antiguo, hasta `limit`. */
  listar(filtro: FiltroAuditoria): Promise<RegistroAuditoria[]>;

  /** Módulos distintos vistos (para poblar el filtro de la pantalla). */
  modulos(): Promise<string[]>;
}
