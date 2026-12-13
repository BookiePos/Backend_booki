/**
 * Registro de auditoría en tipos planos. Es de solo-agregar: se escribe una vez
 * y no se edita ni se borra nunca.
 */
export interface RegistroAuditoria {
  id: string;
  /**
   * Alias legado de `id`: la respuesta HTTP de la consulta sigue exponiendo
   * `_id`. Desaparece cuando se retire el contrato viejo.
   */
  _id: string;
  userId?: string;
  userEmail?: string;
  userName?: string;
  role?: string;
  /** Verbo HTTP: POST/PATCH/PUT/DELETE. */
  method: string;
  /** Ruta afectada (recurso). */
  path: string;
  /** Primer segmento de la ruta. */
  module?: string;
  statusCode?: number;
  success: boolean;
  ip?: string;
  durationMs?: number;
  error?: string;
  /** Evento de negocio explícito (p. ej. 'einvoicing.certificado.reemplazado'). */
  action?: string;
  /** Datos del evento: solo texto y nunca secretos. */
  detail?: Record<string, string>;
  /** Cuándo se registró. */
  at?: Date;
}

/** Lo que se agrega al registro: el id y la hora los pone la base. */
export type NuevoRegistroAuditoria = Omit<RegistroAuditoria, 'id' | '_id' | 'at'>;

/** Filtro de la consulta; las fechas ya vienen como instantes. */
export interface FiltroAuditoria {
  userEmail?: string;
  module?: string;
  /** Verbo HTTP en mayúsculas. */
  method?: string;
  desde?: Date;
  hasta?: Date;
  limit: number;
}
