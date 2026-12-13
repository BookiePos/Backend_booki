import type { ParamGroup, ParamValueType } from './params.constants';

/** Valor de una vigencia: número, texto o booleano según `valueType`. */
export type ParamValue = number | string | boolean;

/** Una versión (vigencia) de un parámetro, en tipos planos. */
export interface ParametroVersion {
  id: string;
  key: string;
  label: string;
  group: ParamGroup;
  valueType: ParamValueType;
  value: ParamValue;
  /** `null` = parámetro global de la empresa; con id = excepción de esa sede. */
  sedeId: string | null;
  unit?: string;
  /** Inicio de vigencia (YYYY-MM-DD). */
  effectiveFrom: string;
  note?: string;
  system: boolean;
  createdByEmail?: string;
}

/** Datos para abrir una versión nueva. */
export type NuevaVersionParametro = Omit<ParametroVersion, 'id' | 'sedeId'> & { sedeId?: string | null };
