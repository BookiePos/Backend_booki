import type { ReferenciasRepuntadas } from '../existencias';
import type { UnidadDeTrabajo } from './unidad-de-trabajo';

export const FUSION_PRODUCTOS_REPOSITORY = Symbol('FusionProductosRepository');

/**
 * Referencias a un producto que viven en colecciones de OTROS módulos
 * (catálogo, producción, compras, facturas, alias). Se tocan desde aquí y no
 * con sus repositorios: inyectarlos obligaría al inventario a importar módulos
 * que ya lo importan a él.
 */
export interface FusionProductosRepository {
  /**
   * Pasa todo lo que todavía va a mover inventario del producto `origenId` a
   * `destinoId`: vendibles, recetas, compras y órdenes de producción abiertas,
   * facturas sin aplicar y alias de proveedor. Lo que ya ocurrió no se reescribe.
   */
  repuntarReferencias(
    origenId: string,
    destinoId: string,
    unidad?: UnidadDeTrabajo,
  ): Promise<ReferenciasRepuntadas>;
}
