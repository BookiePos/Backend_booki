import {
  invitations,
  refreshTokens,
  roles,
  users,
} from '../../../modules/core-auth/infrastructure/postgres/core-auth.schema';
import { directo } from '../definir';
import type { Copiador } from '../tipos';

/** core-auth: usuarios, roles, invitaciones y refresh tokens de cada empresa. */
export const copiadoresAuth: Copiador[] = [
  directo({ nombre: 'users', alcance: 'empresa', coleccion: 'users', tabla: users }),
  directo({ nombre: 'roles', alcance: 'empresa', coleccion: 'roles', tabla: roles }),
  directo({ nombre: 'invitations', alcance: 'empresa', coleccion: 'invitations', tabla: invitations }),
  directo({ nombre: 'refresh_tokens', alcance: 'empresa', coleccion: 'refresh_tokens', tabla: refreshTokens }),
];
