import { vi } from 'vitest';
import type {
  InvitationPatch,
  InvitationRecord,
  RolePatch,
  RoleRecord,
  UserPatch,
  UserPublicRecord,
  UserRecord,
} from '../domain/auth-records';

/**
 * Repositorios en memoria para las pruebas de servicio de core-auth. Cada
 * método es un `vi.fn` con una implementación real sobre el mapa que se pasa,
 * así que una prueba puede sembrar filas, mutarlas y comprobar tanto el estado
 * como las llamadas. Devuelven COPIAS (como un repositorio de verdad): mutar lo
 * leído no toca lo guardado.
 *
 * No es código de producción: la cobertura lo excluye (`*.test.ts`).
 */

const copiaUsuario = <T extends UserRecord | UserPublicRecord>(u: T): T => ({
  ...u,
  sedeIds: [...u.sedeIds],
  extraPermissions: [...u.extraPermissions],
});

export function usuariosEnMemoria(filas: Record<string, UserRecord>) {
  const valores = () => Object.values(filas);
  return {
    filas,
    findById: vi.fn(async (id: string) =>
      filas[id] ? copiaUsuario(filas[id]!) : null,
    ),
    findByEmail: vi.fn(async (email: string) => {
      const u = valores().find((x) => x.email === email);
      return u ? copiaUsuario(u) : null;
    }),
    findByUsername: vi.fn(async (username: string) => {
      const u = valores().find((x) => x.username === username);
      return u ? copiaUsuario(u) : null;
    }),
    list: vi.fn(async () =>
      valores().map((u) => {
        const { passwordHash: _h, ...publico } = copiaUsuario(u);
        void _h;
        return publico;
      }),
    ),
    // Sin filtro es la cuota de usuarios del plan (1 por defecto).
    count: vi.fn(async () => 1),
    countByRole: vi.fn(
      async (role: string) => valores().filter((u) => u.role === role).length,
    ),
    countActiveByRole: vi.fn(
      async (role: string) =>
        valores().filter((u) => u.role === role && u.active).length,
    ),
    create: vi.fn(async (input: Omit<UserRecord, 'id' | 'active'>) => ({
      id: 'nuevo',
      active: true,
      ...input,
    })),
    update: vi.fn(async (id: string, patch: UserPatch) => {
      const u = filas[id];
      if (!u) return null;
      Object.assign(u, patch);
      return copiaUsuario(u);
    }),
  };
}

export function rolesEnMemoria(filas: Record<string, RoleRecord>) {
  const valores = () => Object.values(filas);
  return {
    filas,
    listOrdered: vi.fn(async () => valores().map((r) => ({ ...r }))),
    findById: vi.fn(async (id: string) => {
      const r = valores().find((x) => x.id === id);
      return r ? { ...r, permissions: [...r.permissions] } : null;
    }),
    findByKey: vi.fn(async (key: string) => {
      const r = valores().find((x) => x.key === key);
      return r ? { ...r, permissions: [...r.permissions] } : null;
    }),
    keyExists: vi.fn(async (key: string) => valores().some((r) => r.key === key)),
    create: vi.fn(async (input: Omit<RoleRecord, 'id' | 'permissionsCustomized'>) => ({
      ...input,
      id: 'nuevo',
      permissionsCustomized: false,
    })),
    update: vi.fn(async (id: string, patch: RolePatch) => {
      const r = valores().find((x) => x.id === id);
      if (!r) return null;
      Object.assign(r, patch);
      return { ...r };
    }),
    deleteById: vi.fn(async (id: string) => {
      for (const k of Object.keys(filas)) if (filas[k]!.id === id) delete filas[k];
    }),
    // Crea la fila si falta; nunca pisa una existente.
    insertSystemRoleIfMissing: vi.fn(
      async (input: Omit<RoleRecord, 'id' | 'permissionsCustomized'>) => {
        if (valores().some((r) => r.key === input.key)) return;
        filas[`id-${input.key}`] = {
          ...input,
          id: `id-${input.key}`,
          permissionsCustomized: false,
        };
      },
    ),
    // Refresca la fila existente (por clave) o la inserta.
    upsertSystemRole: vi.fn(
      async (input: Omit<RoleRecord, 'id' | 'permissionsCustomized'>) => {
        const previa = valores().find((r) => r.key === input.key);
        if (previa) Object.assign(previa, input);
        else {
          filas[`id-${input.key}`] = {
            ...input,
            id: `id-${input.key}`,
            permissionsCustomized: false,
          };
        }
      },
    ),
  };
}

export function invitacionesEnMemoria(filas: InvitationRecord[]) {
  return {
    filas,
    create: vi.fn(
      async (input: {
        email: string;
        role: string;
        tokenHash: string;
        expiresAt: Date;
        invitedBy?: string;
      }) => {
        const inv: InvitationRecord = {
          ...input,
          id: 'inv1',
          status: 'pending',
          createdAt: new Date(),
        };
        filas.push(inv);
        return { ...inv };
      },
    ),
    findById: vi.fn(async (id: string) => {
      const i = filas.find((f) => f.id === id);
      return i ? { ...i } : null;
    }),
    findByTokenHash: vi.fn(async (tokenHash: string) => {
      const i = filas.find((f) => f.tokenHash === tokenHash);
      return i ? { ...i } : null;
    }),
    listRecent: vi.fn(async () => filas.map((f) => ({ ...f }))),
    findPendingByEmail: vi.fn(async (email: string) =>
      filas.filter((f) => f.email === email && f.status === 'pending').map((f) => ({ ...f })),
    ),
    revokePendingByEmail: vi.fn(async () => undefined),
    update: vi.fn(async (id: string, patch: InvitationPatch) => {
      const i = filas.find((f) => f.id === id);
      if (!i) return null;
      Object.assign(i, patch);
      return { ...i };
    }),
  };
}

/** Un usuario con valores por defecto razonables. */
export function usuarioBase(parcial: Partial<UserRecord> & { id: string }): UserRecord {
  return {
    email: `${parcial.id}@x.com`,
    name: 'X',
    passwordHash: 'h',
    role: 'cashier',
    extraPermissions: [],
    sedeIds: [],
    active: true,
    ...parcial,
  };
}

/** Un rol con valores por defecto razonables. */
export function rolBase(parcial: Partial<RoleRecord> & { key: string }): RoleRecord {
  return {
    id: `id-${parcial.key}`,
    name: parcial.key,
    description: '',
    permissions: [],
    isSystem: true,
    permissionsCustomized: false,
    ...parcial,
  };
}
