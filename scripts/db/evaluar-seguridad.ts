// Lógica PURA de la verificación de seguridad del schema `app` (sin base de datos).
// La consulta al catálogo vive en `verificar-seguridad.ts`; aquí solo se evalúan
// sus filas, para poder probarlo con datos simulados (ver evaluar-seguridad.spec.ts).

export interface TablaCatalogo {
  tabla: string;
  rlsHabilitada: boolean;
  rlsForzada: boolean;
  tieneBusinessId: boolean;
}

export interface PoliticaCatalogo {
  tabla: string;
  politica: string;
  /** Expresión USING deparseada por Postgres (puede ser null). */
  using: string | null;
  /** Expresión WITH CHECK deparseada por Postgres (puede ser null). */
  withCheck: string | null;
}

export interface RolCatalogo {
  rol: string;
  superusuario: boolean;
  bypassRls: boolean;
}

export interface PrivilegioCatalogo {
  /** Ej.: `schema app`, `tabla app.ventas`, `función app.current_business_id()`. */
  objeto: string;
  /** `PUBLIC` o el nombre del rol. */
  grantee: string;
  privilegio: string;
}

export interface DatosCatalogo {
  tablas: TablaCatalogo[];
  politicas: PoliticaCatalogo[];
  roles: RolCatalogo[];
  privilegios: PrivilegioCatalogo[];
  /** Roles de Supabase que existen en esta base (anon, authenticated). */
  rolesSupabaseExistentes: string[];
}

export interface Hallazgo {
  regla: 'rls' | 'privilegios' | 'booki_app' | 'politica_tenant';
  mensaje: string;
}

export interface Resultado {
  hallazgos: Hallazgo[];
  avisos: string[];
}

export const ROLES_SUPABASE = ['anon', 'authenticated'] as const;
const USA_FUNCION_TENANT = /current_business_id\s*\(/i;

export function evaluarSeguridad(d: DatosCatalogo): Resultado {
  const hallazgos: Hallazgo[] = [];
  const avisos: string[] = [];

  // 1) Toda tabla de `app` con RLS habilitada Y forzada.
  for (const t of d.tablas) {
    if (!t.rlsHabilitada) {
      hallazgos.push({ regla: 'rls', mensaje: `La tabla app.${t.tabla} no tiene RLS habilitada (ENABLE ROW LEVEL SECURITY).` });
    }
    if (!t.rlsForzada) {
      hallazgos.push({ regla: 'rls', mensaje: `La tabla app.${t.tabla} no tiene RLS forzada (FORCE ROW LEVEL SECURITY).` });
    }
  }

  // 2) anon / authenticated / PUBLIC sin ningún privilegio sobre `app`.
  const existentes = new Set(d.rolesSupabaseExistentes);
  for (const r of ROLES_SUPABASE) {
    if (!existentes.has(r)) {
      avisos.push(`El rol "${r}" no existe en esta base (Postgres local): se omite su comprobación de privilegios.`);
    }
  }
  for (const p of d.privilegios) {
    const esPublic = p.grantee === 'PUBLIC';
    if (!esPublic && !(ROLES_SUPABASE as readonly string[]).includes(p.grantee)) continue;
    if (!esPublic && !existentes.has(p.grantee)) continue;
    hallazgos.push({
      regla: 'privilegios',
      mensaje: `${esPublic ? 'PUBLIC' : `El rol ${p.grantee}`} tiene ${p.privilegio} sobre ${p.objeto}.`,
    });
  }

  // 3) booki_app sin superusuario ni BYPASSRLS.
  const app = d.roles.find((r) => r.rol === 'booki_app');
  if (!app) {
    avisos.push('El rol "booki_app" no existe todavía: se omite su comprobación.');
  } else {
    if (app.superusuario) hallazgos.push({ regla: 'booki_app', mensaje: 'El rol booki_app es superusuario (rolsuper).' });
    if (app.bypassRls) hallazgos.push({ regla: 'booki_app', mensaje: 'El rol booki_app tiene BYPASSRLS (rolbypassrls).' });
  }

  // 4) Tablas con business_id: al menos una política que use app.current_business_id().
  for (const t of d.tablas.filter((x) => x.tieneBusinessId)) {
    const ok = d.politicas.some(
      (p) => p.tabla === t.tabla && (USA_FUNCION_TENANT.test(p.using ?? '') || USA_FUNCION_TENANT.test(p.withCheck ?? '')),
    );
    if (!ok) {
      hallazgos.push({
        regla: 'politica_tenant',
        mensaje: `La tabla app.${t.tabla} tiene business_id pero ninguna política usa app.current_business_id().`,
      });
    }
  }

  if (d.tablas.length === 0) avisos.push('El schema "app" no tiene tablas: ¿corriste `pnpm db:migrate`?');

  return { hallazgos, avisos };
}

export function formatearResultado(r: Resultado): string {
  const l: string[] = [];
  for (const a of r.avisos) l.push(`AVISO: ${a}`);
  for (const h of r.hallazgos) l.push(`FALLA [${h.regla}]: ${h.mensaje}`);
  l.push(
    r.hallazgos.length === 0
      ? 'Verificación de seguridad del schema app: OK.'
      : `Verificación de seguridad del schema app: ${r.hallazgos.length} falla(s).`,
  );
  return l.join('\n');
}
