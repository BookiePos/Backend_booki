import { cajaMovements, cajaSessions } from '../../../modules/caja/infrastructure/postgres/caja.schema';
import { directo } from '../definir';
import type { Copiador } from '../tipos';

/** Turnos de caja y sus movimientos de efectivo. */
export const copiadoresCaja: Copiador[] = [
  directo({
    nombre: 'caja_sessions',
    alcance: 'empresa',
    coleccion: 'caja_sessions',
    tabla: cajaSessions,
    sumas: [
      'openingAmount',
      'countedAmount',
      'expectedCash',
      'difference',
      'salesCount',
      'salesTotal',
      'cashSalesTotal',
      'movementsIn',
      'movementsOut',
    ],
  }),
  directo({ nombre: 'caja_movements', alcance: 'empresa', coleccion: 'caja_movements', tabla: cajaMovements, sumas: ['amount'] }),
];
