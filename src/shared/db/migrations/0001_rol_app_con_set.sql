-- La conexión de la app debe poder hacer `SET ROLE booki_app`.
--
-- En Supabase (Postgres 17) `postgres` no es superusuario: al crear el rol queda
-- como miembro con ADMIN OPTION pero sin la opción SET (la concede
-- `supabase_admin`), así que el `GRANT` condicional de 0000 no hizo nada y
-- `set local role booki_app` fallaba con 42501. Desde Postgres 16 la opción SET
-- se concede explícita; en 15 la membresía ya basta para SET ROLE.
DO $$
BEGIN
  IF current_setting('server_version_num')::int >= 160000 THEN
    EXECUTE format('GRANT booki_app TO %I WITH SET TRUE, INHERIT FALSE', current_user);
  ELSIF NOT pg_has_role(current_user, 'booki_app', 'MEMBER') THEN
    EXECUTE format('GRANT booki_app TO %I', current_user);
  END IF;
END
$$;
