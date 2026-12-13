import type { TaxBasis, TaxKind } from './tax.constants';

/** Una vigencia de un impuesto, en tipos planos. */
export interface TarifaImpuesto {
  id: string;
  /** Código estable en mayúsculas (IVA_19, INC_8). */
  code: string;
  name: string;
  kind: TaxKind;
  /** Porcentaje (19 = 19 %) o pesos por unidad si `basis` es `por_unidad`. */
  rate: number;
  basis?: TaxBasis;
  /** Inicio de vigencia (YYYY-MM-DD). */
  effectiveFrom: string;
  active: boolean;
  system: boolean;
  note?: string;
  createdByEmail?: string;
}

/** Datos para abrir una vigencia nueva. */
export type NuevaTarifaImpuesto = Omit<TarifaImpuesto, 'id'>;

/** Metadatos que valen para todas las vigencias de un código. */
export interface MetadatosImpuesto {
  name?: string;
  active?: boolean;
}
