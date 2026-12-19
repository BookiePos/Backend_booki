export const DEDUCTION_STATUSES = [
  'pending', // creado (p.ej. consumo POS), a la espera de aprobación
  'approved', // aprobado; entrará en la próxima corrida
  'applied', // ya descontado en una corrida
  'rejected', // rechazado, no se descuenta
  'cancelled', // anulado antes de aplicar
] as const;
export type DeductionStatus = (typeof DEDUCTION_STATUSES)[number];

/**
 * Origen de la deducción: `sale` (consumo POS), `manual` (lo cargó una
 * persona) o `arrastre` (saldo a cargo de una nómina anterior, creado por el
 * cierre). `arrastre` no se acepta por la API.
 */
export const DEDUCTION_SOURCES = ['sale', 'manual', 'arrastre'] as const;
export type DeductionSource = (typeof DEDUCTION_SOURCES)[number];

/** Los orígenes que acepta la API al crear una deducción. */
export const DEDUCTION_SOURCES_API = ['sale', 'manual'] as const;

export const LIQUIDACION_ESTADOS = ['borrador', 'aprobada', 'anulada'] as const;
export type LiquidacionEstado = (typeof LIQUIDACION_ESTADOS)[number];

/** Nombre del índice único del pago de prestación vivo (un pago por trabajador, prestación y tramo). */
export const INDICE_PAGO_PRESTACION_VIVO = 'pago_prestacion_vivo_unico';
