// Verifica la seguridad del schema `app` contra la base de `DATABASE_URL`.
// Sale con código 1 si hay fallas (RLS, privilegios, rol booki_app, políticas).
//
// Uso:  DATABASE_URL=... node scripts/db/verificar-seguridad.ts   (Node >= 22.18 / 24)
//       o con tsx:  pnpm dlx tsx scripts/db/verificar-seguridad.ts
//
// Solo lee el catálogo; no modifica nada. La evaluación está en evaluar-seguridad.ts.
import postgres from 'postgres';
import {
  evaluarSeguridad,
  formatearResultado,
  ROLES_SUPABASE,
  type DatosCatalogo,
} from './evaluar-seguridad.ts';

export async function leerCatalogo(sql: postgres.Sql): Promise<DatosCatalogo> {
  const tablas = await sql<{ tabla: string; rls: boolean; forzada: boolean; tiene_bid: boolean }[]>`
    select c.relname as tabla, c.relrowsecurity as rls, c.relforcerowsecurity as forzada,
           exists (select 1 from pg_attribute a
                    where a.attrelid = c.oid and a.attname = 'business_id'
                      and a.attnum > 0 and not a.attisdropped) as tiene_bid
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'app' and c.relkind in ('r', 'p')
     order by c.relname`;

  const politicas = await sql<{ tabla: string; politica: string; using: string | null; check: string | null }[]>`
    select tablename as tabla, policyname as politica, qual as using, with_check as check
      from pg_policies where schemaname = 'app'`;

  const roles = await sql<{ rol: string; su: boolean; bypass: boolean }[]>`
    select rolname as rol, rolsuper as su, rolbypassrls as bypass
      from pg_roles where rolname = 'booki_app'`;

  const existentes = await sql<{ rol: string }[]>`
    select rolname as rol from pg_roles where rolname in ${sql([...ROLES_SUPABASE])}`;

  // ACL efectivas (acldefault cubre objetos con ACL null: p. ej. las funciones
  // dan EXECUTE a PUBLIC por defecto). grantee 0 = PUBLIC.
  const privilegios = await sql<{ objeto: string; grantee: string; privilegio: string }[]>`
    with acls as (
      select 'schema app' as objeto,
             aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) as a
        from pg_namespace n where n.nspname = 'app'
      union all
      select case c.relkind when 'S' then 'secuencia app.' else 'tabla app.' end || c.relname,
             aclexplode(coalesce(c.relacl, acldefault((case c.relkind when 'S' then 's' else 'r' end)::"char", c.relowner)))
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'app' and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
      union all
      select 'función app.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
             aclexplode(coalesce(p.proacl, acldefault('f', p.proowner)))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'app'
    )
    select objeto,
           case when (a).grantee = 0 then 'PUBLIC' else (a).grantee::regrole::text end as grantee,
           (a).privilege_type as privilegio
      from acls
     where (a).grantee = 0
        or (a).grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated'))
     order by 1, 2, 3`;

  return {
    tablas: tablas.map((t) => ({
      tabla: t.tabla,
      rlsHabilitada: t.rls,
      rlsForzada: t.forzada,
      tieneBusinessId: t.tiene_bid,
    })),
    politicas: politicas.map((p) => ({ tabla: p.tabla, politica: p.politica, using: p.using, withCheck: p.check })),
    roles: roles.map((r) => ({ rol: r.rol, superusuario: r.su, bypassRls: r.bypass })),
    privilegios: privilegios.map((p) => ({ objeto: p.objeto, grantee: p.grantee, privilegio: p.privilegio })),
    rolesSupabaseExistentes: existentes.map((r) => r.rol),
  };
}

async function main(): Promise<number> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('Falta DATABASE_URL. Define la cadena de conexión y vuelve a correr la verificación.');
    return 2;
  }
  // max 1 + prepare:false: compatible con Supavisor en modo transacción (6543).
  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  try {
    const resultado = evaluarSeguridad(await leerCatalogo(sql));
    console.log(formatearResultado(resultado));
    return resultado.hallazgos.length === 0 ? 0 : 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().then(
  (codigo) => process.exit(codigo),
  (e: unknown) => {
    console.error('No se pudo verificar la seguridad:', e instanceof Error ? e.message : e);
    process.exit(2);
  },
);
