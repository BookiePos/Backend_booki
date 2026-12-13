/**
 * Configuración de Postgres (Supabase) para la migración desde Mongo (fase 1).
 *
 * `DATABASE_URL` es OPCIONAL mientras la app siga en Mongo: si falta, el
 * `PostgresModule` no crea cliente y todo arranca como hoy. Si está, debe ser
 * una URL `postgres://` o `postgresql://` válida; una mal escrita detiene el
 * arranque (mejor que descubrirlo en la primera consulta).
 *
 * En producción la URL es la del pooler Supavisor en modo transacción (puerto
 * 6543): cada función serverless abre pocas conexiones y el pooler las reparte.
 * Ese modo no admite *prepared statements*, de ahí `prepare: false`.
 */
export interface ConfigPostgres {
  /** URL de la app (pooler en modo transacción). `undefined` = Postgres apagado. */
  url?: string;
  /**
   * URL para migrar (`DATABASE_URL_MIGRACIONES`): conexión directa o pooler en
   * modo sesión (5432). Si falta se usa `url`.
   */
  urlMigraciones?: string;
}

/** Puerto del pooler de Supabase en modo transacción. */
export const PUERTO_POOLER_TRANSACCION = '6543';

/**
 * Opciones del cliente `postgres` para funciones serverless: pocas conexiones,
 * se sueltan rápido al quedar ociosas (la función se congela entre requests) y
 * nada de *prepared statements* (Supavisor en modo transacción no los soporta).
 */
export const OPCIONES_POSTGRES = {
  prepare: false,
  max: 3,
  idle_timeout: 20,
  connect_timeout: 10,
  max_lifetime: 60 * 30,
} as const;

function validarUrl(nombre: string, valor: string | undefined): string | undefined {
  const limpio = valor?.trim();
  if (!limpio) return undefined;
  let url: URL;
  try {
    url = new URL(limpio);
  } catch {
    throw new Error(`${nombre} no es una URL válida.`);
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(`${nombre} debe empezar por postgres:// o postgresql://.`);
  }
  if (!url.hostname) throw new Error(`${nombre} no trae servidor.`);
  return limpio;
}

/** Lee y valida la configuración de Postgres. Nunca la exige. */
export function leerConfigPostgres(env: NodeJS.ProcessEnv = process.env): ConfigPostgres {
  const url = validarUrl('DATABASE_URL', env.DATABASE_URL);
  const urlMigraciones = validarUrl('DATABASE_URL_MIGRACIONES', env.DATABASE_URL_MIGRACIONES) ?? url;
  return { url, urlMigraciones };
}

/** ¿La URL apunta al pooler en modo transacción? Solo para avisar en el log. */
export function esPoolerTransaccion(url: string): boolean {
  return new URL(url).port === PUERTO_POOLER_TRANSACCION;
}
