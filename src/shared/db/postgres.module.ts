import { Global, Inject, Injectable, Logger, Module, type OnModuleDestroy } from '@nestjs/common';
import { drizzle, type PostgresJsDatabase, type PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { esPoolerTransaccion, leerConfigPostgres, OPCIONES_POSTGRES } from '../config/postgres';
import { uriSinCredenciales } from '../config/mongo';
import * as schema from './schema';
import { tenantTx, withControl, withTenant, type TxDeEmpresa } from './tenancy';

export type EsquemaDb = typeof schema;
export type BaseDatosPg = PostgresJsDatabase<EsquemaDb>;
export type TxPg = TxDeEmpresa<PostgresJsQueryResultHKT, EsquemaDb>;

/** Cliente Drizzle, o `null` si `DATABASE_URL` no está (la app sigue solo en Mongo). */
export const POSTGRES_DB = Symbol('POSTGRES_DB');
const POSTGRES_CLIENTE = Symbol('POSTGRES_CLIENTE');

/**
 * Crea el cliente `postgres` sin conectar: postgres.js abre la conexión en la
 * primera consulta, así que tenerlo configurado no cuesta nada mientras nadie
 * lo use.
 */
function crearCliente(): postgres.Sql | null {
  const { url } = leerConfigPostgres();
  if (!url) return null;
  const logger = new Logger('PostgresModule');
  if (process.env.VERCEL && !esPoolerTransaccion(url)) {
    logger.warn('DATABASE_URL no usa el pooler en modo transacción (6543): en serverless se agotan las conexiones.');
  }
  logger.log(`Postgres configurado: ${uriSinCredenciales(url)}`);
  return postgres(url, { ...OPCIONES_POSTGRES });
}

/** Acceso a Postgres atado a la empresa. Lo inyectan los repositorios de la fase 3. */
@Injectable()
export class PostgresService implements OnModuleDestroy {
  constructor(
    @Inject(POSTGRES_DB) private readonly db: BaseDatosPg | null,
    @Inject(POSTGRES_CLIENTE) private readonly cliente: postgres.Sql | null,
  ) {}

  /** ¿Hay `DATABASE_URL`? */
  get disponible(): boolean {
    return this.db !== null;
  }

  private base(): BaseDatosPg {
    if (!this.db) throw new Error('Postgres no está configurado (falta DATABASE_URL).');
    return this.db;
  }

  /** Transacción de la empresa `businessId` (o la del contexto si es `undefined`). */
  withTenant<T>(businessId: string | undefined, fn: (tx: TxPg) => Promise<T>): Promise<T> {
    return withTenant(this.base(), businessId, fn);
  }

  /** Transacción de la empresa del `TenantContext` activo. */
  tenantTx<T>(fn: (tx: TxPg) => Promise<T>): Promise<T> {
    return tenantTx(this.base(), fn);
  }

  /** Transacción del plano de control (tablas sin empresa, con `politicaControl`). */
  control<T>(fn: (tx: TxPg) => Promise<T>): Promise<T> {
    return withControl(this.base(), fn);
  }

  async onModuleDestroy(): Promise<void> {
    await this.cliente?.end({ timeout: 5 });
  }
}

/**
 * Postgres (Supabase) en paralelo a Mongo durante la migración. Global para que
 * los repositorios no tengan que importarlo módulo por módulo.
 */
@Global()
@Module({
  providers: [
    { provide: POSTGRES_CLIENTE, useFactory: crearCliente },
    {
      provide: POSTGRES_DB,
      inject: [POSTGRES_CLIENTE],
      useFactory: (cliente: postgres.Sql | null): BaseDatosPg | null =>
        cliente ? drizzle(cliente, { schema }) : null,
    },
    PostgresService,
  ],
  exports: [POSTGRES_DB, PostgresService],
})
export class PostgresModule {}
