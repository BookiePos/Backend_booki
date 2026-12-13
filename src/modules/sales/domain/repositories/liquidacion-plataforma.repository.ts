import type { LiquidacionPlataformaData } from '../liquidacion-plataforma';
import type { PlatformCode } from '../platform-orders';

export const LIQUIDACION_PLATAFORMA_REPOSITORY = Symbol('LiquidacionPlataformaRepository');

export type NuevaLiquidacionPlataforma = Omit<
  LiquidacionPlataformaData,
  'id' | '_id' | 'createdAt' | 'updatedAt' | 'status' | 'voidedByEmail' | 'voidedAt'
>;

/** Lo que las liquidaciones activas suman por plataforma, para el resumen. */
export interface TotalLiquidadoPorPlataforma {
  platform: PlatformCode;
  settlements: number;
  received: number;
  commission: number;
  commissionIva: number;
  retenciones: number;
  ajustePrecio: number;
}

/** Liquidaciones de las plataformas de domicilios de la empresa activa. */
export interface LiquidacionPlataformaRepository {
  crear(datos: NuevaLiquidacionPlataforma): Promise<LiquidacionPlataformaData>;

  buscarPorId(id: string): Promise<LiquidacionPlataformaData | null>;

  /** De la sede (y plataforma), la más reciente primero, hasta 100. */
  listar(filtro: { sedeId: string; platform?: PlatformCode }): Promise<LiquidacionPlataformaData[]>;

  /**
   * Toma la anulación con una escritura condicionada a que siga `active` o
   * `voiding`: solo una anulación gana (o se reintenta una a medias). La deja
   * `voiding`. `null` si ya estaba anulada.
   */
  tomarParaAnular(id: string, porEmail: string, en: Date): Promise<LiquidacionPlataformaData | null>;

  /** Deja la liquidación `voiding` (el trabajo de soltar pedidos quedó a medias). */
  marcarAnulando(id: string): Promise<void>;

  /** Cierra la anulación: la deja `void`. */
  marcarAnulada(id: string): Promise<LiquidacionPlataformaData | null>;

  eliminar(id: string): Promise<void>;

  /** Totales de las activas de la sede por plataforma, con fechas `YYYY-MM-DD` inclusive. */
  totalesPorPlataforma(sedeId: string, rango: { desde?: string; hasta?: string }): Promise<TotalLiquidadoPorPlataforma[]>;
}
