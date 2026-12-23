import {
  businesses,
  directorioEmpresas,
  loginFallos,
  passwordResets,
  registrosPendientes,
} from '../../../modules/control/infrastructure/postgres/control.schema';
import { directo } from '../definir';
import type { Copiador } from '../tipos';

/**
 * Plano de control (base `bookipos_control` de Mongo): no pertenece a una
 * empresa, así que no lleva `business_id`. Los `businessId` de `business_directory`
 * y `password_resets` son DATOS de enrutamiento (columna `empresa_id`).
 */
export const copiadoresControl: Copiador[] = [
  directo({
    nombre: 'businesses',
    alcance: 'control',
    coleccion: 'businesses',
    tabla: businesses,
    sumas: ['docsThisMonth', 'docCredits', 'scansThisMonth'],
  }),
  directo({ nombre: 'business_directory', alcance: 'control', coleccion: 'business_directory', tabla: directorioEmpresas }),
  directo({ nombre: 'password_resets', alcance: 'control', coleccion: 'password_resets', tabla: passwordResets }),
  directo({ nombre: 'registros_pendientes', alcance: 'control', coleccion: 'registros_pendientes', tabla: registrosPendientes, sumas: ['envios', 'intentosFallidos'] }),
  // `_id` es la llave ya normalizada (correo o usuario), no un ObjectId: pasa tal cual a `id`.
  directo({ nombre: 'login_fallos', alcance: 'control', coleccion: 'login_fallos', tabla: loginFallos, sumas: ['hits'] }),
];
