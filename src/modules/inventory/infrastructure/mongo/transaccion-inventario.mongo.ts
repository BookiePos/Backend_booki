import { Injectable, Logger } from '@nestjs/common';
import { TenantModelRegistry } from '../../../../shared/tenancy/tenant-model.registry';
import type {
  TransaccionInventario,
  UnidadDeTrabajo,
} from '../../domain/repositories/unidad-de-trabajo';
import { comoUnidad } from './sesion';

/**
 * Transacción de Mongo sobre la base de la empresa activa. Es la única forma
 * en que el inventario agrupa escrituras (stock, fusión de productos).
 */
@Injectable()
export class TransaccionInventarioMongo implements TransaccionInventario {
  private readonly logger = new Logger(TransaccionInventarioMongo.name);

  constructor(private readonly tenant: TenantModelRegistry) {}

  /**
   * Si el servidor de Mongo no soporta transacciones (standalone sin replica
   * set), reintenta sin sesión para no bloquear entornos de desarrollo.
   */
  async ejecutar<T>(fn: (unidad?: UnidadDeTrabajo) => Promise<T>): Promise<T> {
    // Conexión a la base de la empresa activa: la transacción y los modelos
    // (proxies) operan sobre la MISMA base (useCache reutiliza la conexión).
    const connection = this.tenant.connectionFor();
    try {
      return await connection.transaction((session) => fn(comoUnidad(session)));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/replica set|transaction numbers|retryable writes/i.test(message)) {
        this.logger.warn('MongoDB sin soporte de transacciones; ejecutando sin sesión');
        return fn(undefined);
      }
      throw err;
    }
  }
}
