import type {
  CambiosComanda,
  ComandaData,
  NuevaComanda,
  NuevoItemComanda,
} from '../restaurante';
import type { TotalesComanda } from '../totales-comanda';

export const COMANDA_REPOSITORY = Symbol('ComandaRepository');

/** Comandas (cuentas de mesa) de la empresa activa. */
export interface ComandaRepository {
  /** El número `number` es único. */
  crear(nueva: NuevaComanda): Promise<ComandaData>;

  /** La más reciente primero. `sedeIds` `null` = todas. */
  listar(filtro: { sedeIds: readonly string[] | null; estado?: string }): Promise<ComandaData[]>;

  /** `null` si no existe o el id no es válido. */
  buscarPorId(id: string): Promise<ComandaData | null>;

  /** AGREGA los ítems al final y fija los totales. `null` si no existe. */
  agregarItems(id: string, items: NuevoItemComanda[], totales: TotalesComanda): Promise<ComandaData | null>;

  /** Quita el ítem (por el `_id` de su subdocumento) y fija los totales. `null` si no existe. */
  quitarItem(id: string, itemId: string, totales: TotalesComanda): Promise<ComandaData | null>;

  /** Marca todos los ítems como enviados a cocina; estado `sent` y hora de envío. */
  enviarACocina(id: string, enviadaEn: Date): Promise<ComandaData | null>;

  /** Aplica los cambios y guarda (con validación). `null` si no existe. */
  actualizar(id: string, cambios: CambiosComanda): Promise<ComandaData | null>;
}

